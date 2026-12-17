import type { Tx } from "@rechop/server/lib/db";
import {
  and,
  asc,
  desc,
  EmptyFilter,
  eq,
  exists,
  inArray,
  ne,
  notExists,
  or,
  sql,
} from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { PgSelect } from "drizzle-orm/pg-core";
import { alias, QueryBuilder } from "drizzle-orm/pg-core";

import {
  bundleSlotOptionTable,
  bundleSlotTable,
  collectionProductTable,
  priceListListingTable,
  productListingTable,
  productSlugRedirectTable,
  productTable,
  productTranslationTable,
  productVariantTable,
  shelfListingTable,
} from "../../../../drizzle/schema";
import { VersionConflict } from "../../errors";
import {
  availableLocale,
  inDefaultLocale,
} from "../../locales/helpers/queries";
import {
  nameTexts,
  textByLocale,
  valueTexts,
} from "../../locales/helpers/translations";
import type { languageCode } from "../../locales/model";
import { LANGUAGES } from "../../locales/model";
import { storePricing } from "../../price-lists/helpers/queries";
import type { StorePricing } from "../../price-lists/model";
import { priceMapOf } from "../../price-lists/model";
import { carries } from "../../stores/helpers/assortment";
import {
  AssortmentWithoutStore,
  ListingStoreNotFound,
  PriceSortWithoutStore,
  ProductNotFound,
} from "../errors";
import type * as ProductModel from "../model";
import { bundleVariantView, stateOf } from "./bundle-view";
import { choiceDraws, collectionPacks } from "./choice";
import { fillChoices } from "./fill";
import { pooledStock } from "./pooled";
import { packsFrom } from "./ready";

type ProductKey = { id: string } | { slug: string; locale: languageCode };

const countedStock = {
  id: true,
  name: true,
  onHand: true,
  reserved: true,
  lowStockAt: true,
} as const;

export const componentTexts = {
  columns: { locale: true, name: true, slug: true },
  orderBy: { locale: "asc" },
} as const;

export const componentCover = {
  columns: { urlThumb: true },
  orderBy: { position: "asc" },
  limit: 1,
} as const;

export const componentProduct = {
  columns: { id: true, status: true },
  with: { translations: componentTexts, images: componentCover },
} as const;

export const variantPrices = {
  columns: { priceListId: true, amount: true },
  orderBy: { priceListId: "asc" },
  with: { stores: { columns: { id: true }, orderBy: { id: "asc" } } },
} as const;

export const pickableVariant = {
  columns: { id: true, sku: true, productId: true },
  orderBy: { id: "asc" },
  with: {
    prices: variantPrices,
    attributeValues: {
      columns: { id: true },
      orderBy: { id: "asc" },
      with: { translations: valueTexts },
    },
    stock: {
      columns: { quantityPerUnit: true },
      with: { inventory: { columns: countedStock } },
    },
  },
} as const;

export async function staleProduct(tx: Tx, id: string, sent: number) {
  const [changed] = await tx
    .select({ version: productTable.version })
    .from(productTable)
    .where(eq(productTable.id, id));
  return changed
    ? new VersionConflict("product", sent, changed.version)
    : new ProductNotFound();
}

export const listedProduct = eq(productListingTable.productId, productTable.id);
export const translatedIn = (locale: languageCode) =>
  and(
    eq(productTranslationTable.productId, productTable.id),
    eq(productTranslationTable.locale, locale),
  );

const bundleOnlyVariants = (where?: SQL, counted = false) =>
  new QueryBuilder()
    .select(
      counted
        ? { count: sql<number>`count(*)::int` }
        : { id: productVariantTable.id },
    )
    .from(productVariantTable)
    .where(
      and(
        eq(productVariantTable.productId, productTable.id),
        eq(productVariantTable.bundleOnly, true),
        where,
      ),
    );

const pack = alias(productTable, "pack");

const publishedOffers = (where: SQL) =>
  new QueryBuilder()
    .select({ id: bundleSlotOptionTable.id })
    .from(bundleSlotOptionTable)
    .innerJoin(
      bundleSlotTable,
      eq(bundleSlotTable.id, bundleSlotOptionTable.slotId),
    )
    .innerJoin(pack, eq(pack.id, bundleSlotTable.bundleProductId))
    .where(and(where, eq(pack.status, "PUBLISHED")));

const unsold = and(
  notExists(
    publishedOffers(
      eq(bundleSlotOptionTable.componentVariantId, productVariantTable.id),
    ),
  ),
  or(
    ne(productTable.status, "PUBLISHED"),
    notExists(
      publishedOffers(
        sql`${bundleSlotOptionTable.collectionId} = any(array(${new QueryBuilder()
          .select({ id: collectionProductTable.collectionId })
          .from(collectionProductTable)
          .where(eq(collectionProductTable.productId, productTable.id))}))`,
      ),
    ),
  ),
) as SQL;

type SortKey =
  | NonNullable<ProductModel.getQuery["sortBy"]>
  | NonNullable<ProductModel.publicQuery["sortBy"]>
  | "position";

const stockKeys = ({
  stockState,
  stockDimension,
  totalStock,
  stockRatio,
}: typeof productListingTable | typeof shelfListingTable) => ({
  stock: [stockState, stockDimension, totalStock, productTable.id],
  level: [stockRatio, productTable.id],
});
const sortKeys = {
  name: [productTranslationTable.name, productTable.id],
  createdAt: [productTable.createdAt, productTable.id],
  updatedAt: [productTable.updatedAt, productTable.id],
  priceMin: [priceListListingTable.priceMin, productTable.id],
  priceMax: [priceListListingTable.priceMax, productTable.id],
  ...stockKeys(productListingTable),
  position: [collectionProductTable.position],
} satisfies Record<SortKey, unknown[]>;

const shelfKeys = { ...sortKeys, ...stockKeys(shelfListingTable) };

const PRICE_SORTS = new Set<SortKey>(["priceMin", "priceMax"]);

export const listingOrder = (
  sort: SortKey,
  sortDir?: "asc" | "desc",
  { unpriced = false, pooled = false } = {},
) => {
  const direction = sortDir === "desc" ? desc : asc;
  const nullable = sort === "level" || (unpriced && PRICE_SORTS.has(sort));
  return (pooled ? shelfKeys : sortKeys)[sort].map((key, index) =>
    nullable && index === 0
      ? sql`${direction(key)} nulls last`
      : direction(key),
  );
};

export const sortsByPrice = (sort?: SortKey) =>
  sort !== undefined && PRICE_SORTS.has(sort);

export const sortsByStock = (sort?: SortKey) =>
  sort === "stock" || sort === "level";

export type StoreShelf = Pick<
  StorePricing,
  "id" | "priceListId" | "assortment" | "stockPoolId"
>;

export type ShopRef = Pick<StoreShelf, "id">;

export async function pricedStore(
  tx: Pick<Tx, "select">,
  {
    shelf,
    storeId,
    sortBy,
    assortment,
  }: {
    shelf?: ShopRef;
    storeId?: string;
    sortBy?: SortKey;
    assortment?: ProductModel.getQuery["assortment"];
  },
) {
  if (shelf) {
    return await storePricing(tx, shelf.id);
  }
  if (!storeId) {
    if (assortment) {
      return new AssortmentWithoutStore();
    }
    return sortsByPrice(sortBy) ? new PriceSortWithoutStore() : undefined;
  }
  const store = await storePricing(tx, storeId);
  return store instanceof Error ? new ListingStoreNotFound(storeId) : store;
}

export async function onShelf(
  tx: Pick<Tx, "select">,
  store: StoreShelf,
  productIds: string[],
) {
  return await tx
    .select({
      id: priceListListingTable.productId,
      kind: productTable.kind,
      ...shelfColumns,
    })
    .from(priceListListingTable)
    .innerJoin(
      productTable,
      eq(productTable.id, priceListListingTable.productId),
    )
    .where(
      and(
        eq(priceListListingTable.priceListId, store.priceListId),
        inArray(priceListListingTable.productId, productIds),
        eq(productTable.status, "PUBLISHED"),
        carries(store, priceListListingTable.productId),
      ),
    );
}

export function joinStore<T extends PgSelect>(
  select: T,
  { shelf, store }: { shelf?: StoreShelf; store?: StoreShelf },
) {
  if (shelf) {
    select.innerJoin(
      priceListListingTable,
      and(shelved(shelf), carries(shelf, productTable.id)),
    );
  } else if (store) {
    select.leftJoin(priceListListingTable, shelved(store));
  }
}

export const stockedIn = (store: StoreShelf) =>
  and(
    eq(shelfListingTable.productId, productTable.id),
    eq(shelfListingTable.stockPoolId, store.stockPoolId),
    eq(shelfListingTable.priceListId, store.priceListId),
    carries(store, shelfListingTable.productId),
  );

export function joinStock<T extends PgSelect>(
  select: T,
  stock: ProductModel.getQuery["stock"],
  store: StoreShelf | undefined,
) {
  if (stock && stock !== "untracked" && store) {
    select.innerJoin(shelfListingTable, stockedIn(store));
  } else if (stock) {
    select.innerJoin(productListingTable, listedProduct);
  }
}

export const storePrices = (store: StoreShelf | undefined) =>
  store
    ? {
        priceMin: sql<number | null>`${priceListListingTable.priceMin}`,
        priceMax: sql<number | null>`${priceListListingTable.priceMax}`,
        carried: sql<boolean | null>`${carries(store, productTable.id)}`,
      }
    : {
        priceMin: sql<number | null>`null`,
        priceMax: sql<number | null>`null`,
        carried: sql<boolean | null>`null`,
      };

export const shelved = ({ priceListId }: StoreShelf) =>
  and(
    eq(priceListListingTable.productId, productTable.id),
    eq(priceListListingTable.priceListId, priceListId),
  );

export const shelfColumns = {
  variantCount: priceListListingTable.variantCount,
  priceMin: priceListListingTable.priceMin,
  priceMax: priceListListingTable.priceMax,
};

export const bundleOnlyCounts = (counted: boolean) =>
  counted
    ? {
        bundleOnlyCount: sql<number>`(${bundleOnlyVariants(undefined, true)})`,
        unsoldCount: sql<number>`(${bundleOnlyVariants(unsold, true)})`,
      }
    : { bundleOnlyCount: sql<number>`0`, unsoldCount: sql<number>`0` };

export const listingFilters = ({
  locale,
  name,
  status: productStatus,
  kind,
  categories,
  ids,
  stock,
  untranslated,
  bundleOnly,
  store,
  assortment,
}: Pick<
  ProductModel.getQuery,
  | "locale"
  | "name"
  | "status"
  | "categories"
  | "ids"
  | "stock"
  | "untranslated"
  | "bundleOnly"
  | "assortment"
> & { kind?: ProductModel.productKind; store?: StoreShelf }) =>
  and(
    productStatus && eq(productTable.status, productStatus),
    store && assortment
      ? carries(store, productTable.id, assortment === "in")
      : undefined,
    bundleOnly
      ? exists(bundleOnlyVariants(bundleOnly === "unsold" ? unsold : undefined))
      : undefined,
    kind === "BUNDLE"
      ? sql`${productTable.id} = any(array(${new QueryBuilder()
          .select({ id: pack.id })
          .from(pack)
          .where(eq(pack.kind, "BUNDLE"))}))`
      : kind && eq(productTable.kind, kind),
    name
      ? sql`${productTranslationTable.searchVector} @@ plainto_tsquery(${LANGUAGES[locale]}::regconfig, ${name})`
      : undefined,
    categories?.length
      ? inArray(productTable.categoryId, categories)
      : undefined,
    ids?.length ? inArray(productTable.id, ids) : undefined,
    stock === "untracked"
      ? eq(productListingTable.stockCount, 0)
      : stock &&
          eq(
            (store ? shelfListingTable : productListingTable).stockState,
            stock,
          ),
    untranslated
      ? notExists(
          new QueryBuilder()
            .select({ productId: productTranslationTable.productId })
            .from(productTranslationTable)
            .where(
              and(
                eq(productTranslationTable.productId, productTable.id),
                eq(productTranslationTable.locale, untranslated),
              ),
            ),
        )
      : undefined,
  );

const load = (
  tx: Tx,
  key: ProductKey,
  productStatus: ProductModel.productStatus | undefined,
) =>
  tx.query.product.findFirst({
    columns: { organizationId: false },
    where: {
      ...("id" in key
        ? { id: key.id }
        : { translations: { slug: key.slug, locale: key.locale } }),
      status: productStatus ?? EmptyFilter,
    },
    with: {
      translations: {
        columns: { locale: true, name: true, slug: true, description: true },
        orderBy: { locale: "asc" },
      },
      category: {
        columns: { id: true },
        with: {
          translations: nameTexts,
          attributes: {
            columns: { id: true },
            orderBy: { id: "asc" },
            with: {
              translations: nameTexts,
              values: {
                columns: { id: true },
                orderBy: { id: "asc" },
                with: {
                  translations: valueTexts,
                },
              },
            },
          },
        },
      },
      images: {
        columns: { productId: false, organizationId: false },
        orderBy: { position: "asc" },
      },
      variants: {
        columns: {
          id: true,
          sku: true,
          bundleOnly: true,
        },
        orderBy: { id: "asc" },
        with: {
          prices: variantPrices,
          holders: {
            columns: {},
            with: {
              slot: {
                columns: {},
                with: {
                  bundle: {
                    columns: { id: true, status: true },
                    with: {
                      translations: {
                        columns: { locale: true, name: true, slug: true },
                        orderBy: { locale: "asc" },
                      },
                    },
                  },
                },
              },
            },
          },
          readyStock: { columns: countedStock },
          stock: {
            columns: { inventoryId: true, quantityPerUnit: true },
            orderBy: { inventoryId: "asc" },
            with: {
              inventory: {
                columns: {
                  id: true,
                  productId: true,
                  name: true,
                  dimension: true,
                  onHand: true,
                  reserved: true,
                  lowStockAt: true,
                },
                with: {
                  product: {
                    columns: { id: true },
                    with: {
                      translations: {
                        columns: { name: true },
                        where: {
                          RAW: inDefaultLocale,
                        },
                      },
                    },
                  },
                },
              },
            },
          },
          attributeValues: {
            columns: { id: true, attributeId: true },
            orderBy: { id: "asc" },
            with: {
              translations: valueTexts,
            },
          },
          names: nameTexts,
          slots: {
            columns: { id: true, quantity: true, position: true },
            orderBy: { position: "asc" },
            with: {
              options: {
                columns: { id: true, priceDelta: true, collectionId: true },
                orderBy: { id: "asc" },
                with: {
                  variant: {
                    ...pickableVariant,
                    with: {
                      ...pickableVariant.with,
                      product: componentProduct,
                    },
                  },
                  inventory: { columns: countedStock },
                  collection: {
                    columns: { id: true },
                    with: {
                      translations: nameTexts,
                      items: {
                        columns: {},
                        orderBy: { position: "asc" },
                        with: {
                          product: {
                            columns: { id: true, status: true, kind: true },
                            with: {
                              translations: componentTexts,
                              images: componentCover,
                              variants: pickableVariant,
                            },
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
      collections: {
        columns: { collectionId: true },
        orderBy: { collectionId: "asc" },
      },
      listing: {
        columns: { productId: false, stockRatio: false, organizationId: false },
      },
    },
  });

export async function find(
  {
    status: productStatus,
    pool,
    ...key
  }: ProductKey & { status?: ProductModel.productStatus; pool?: string },
  tx: Tx,
): Promise<ProductModel.productResult | undefined> {
  const product = await pooledStock(
    tx,
    await load(tx, key, productStatus),
    pool,
  );
  if (!product) {
    return;
  }
  const { collections, listing, translations, category, variants, ...columns } =
    product;
  const shared = {
    ...columns,
    ...listing,
    translations: Object.fromEntries(
      translations.map(({ locale, ...text }) => [locale, text]),
    ),
    collectionIds: collections.map((c) => c.collectionId),
  };
  const offering = await offeringPacks(tx, product);
  const stocked = variants.map(({ stock, holders, readyStock, ...variant }) => {
    const drawn = stock.map(({ quantityPerUnit, inventory }) => ({
      quantityPerUnit,
      productId: inventory.productId,
      quantity: inventory.onHand - inventory.reserved,
      lowStockAt: inventory.lowStockAt,
    }));
    const assemblable = packsFrom(
      drawn.map(({ quantityPerUnit, quantity }) => ({
        perPack: quantityPerUnit,
        quantity,
      })),
    );
    const ready = readyStock && readyStock.onHand - readyStock.reserved;
    const units =
      assemblable === null || ready === null
        ? assemblable
        : assemblable + ready;
    const componentsLow = drawn.some(
      ({ productId, quantity, lowStockAt }) =>
        (product.kind === "BUNDLE" || productId === product.id) &&
        quantity <= lowStockAt,
    );
    return {
      ...variant,
      bundles: packsOf([...holders, ...offering]),
      stock,
      ready,
      available: units,
      stockState: stateOf(
        units,
        componentsLow &&
          (readyStock === null || (ready ?? 0) <= readyStock.lowStockAt),
      ),
    };
  });
  if (shared.kind === "BUNDLE" || !category) {
    const fills = fillChoices(
      await choiceDraws(
        tx,
        (column) => eq(column, product.id),
        pool ? { id: pool } : undefined,
      ),
    );
    return {
      ...shared,
      kind: "BUNDLE",
      categoryId: null,
      category: null,
      variants: stocked.map(
        ({
          stock: _,
          attributeValues: __,
          names,
          slots,
          bundleOnly: ___,
          bundles: ____,
          ready,
          ...variant
        }) => ({
          ready,
          ...variant,
          ...bundleVariantView(slots, {
            ...variant,
            fill: fills.get(variant.id),
          }),
          names: textByLocale(names, "name"),
        }),
      ),
    } satisfies ProductModel.bundleResult;
  }
  const inventories = new Map(
    stocked.flatMap(({ stock }) =>
      stock.map(
        ({ inventory: { product: owner, onHand, reserved, ...inventory } }) =>
          [
            inventory.id,
            {
              ...inventory,
              quantity: onHand - reserved,
              reserved,
              productName: owner?.translations[0]?.name ?? null,
            },
          ] as const,
      ),
    ),
  );
  return {
    ...shared,
    kind: "SINGLE",
    categoryId: category.id,
    category: {
      id: category.id,
      name: textByLocale(category.translations, "name"),
      attributes: category.attributes.map((attribute) => ({
        id: attribute.id,
        name: textByLocale(attribute.translations, "name"),
        values: attribute.values.map((value) => ({
          id: value.id,
          value: textByLocale(value.translations, "value"),
        })),
      })),
    },
    inventories: [...inventories.values()].toSorted((a, b) =>
      a.id.localeCompare(b.id),
    ),
    variants: stocked.map(
      ({
        stock,
        attributeValues,
        names: _,
        slots: __,
        ready: ___,
        prices,
        ...variant
      }) => ({
        ...variant,
        prices: priceMapOf(prices),
        attributeValues: attributeValues.map(
          ({ translations: values, ...value }) => ({
            ...value,
            value: textByLocale(values, "value"),
          }),
        ),
        stock: stock.length
          ? stock.map(({ inventoryId, quantityPerUnit }) => ({
              inventoryId,
              quantityPerUnit,
            }))
          : null,
      }),
    ),
  } satisfies ProductModel.singleResult;
}

interface Translated {
  locale: languageCode;
}

type Holder = ProductModel.singleResult["variants"][number]["bundles"][number];

async function offeringPacks(
  tx: Tx,
  product: { id: string; kind: ProductModel.productKind; status: string },
) {
  if (product.kind !== "SINGLE" || product.status !== "PUBLISHED") {
    return [];
  }
  const ids = await collectionPacks(tx, { productIds: [product.id] });
  const packs = ids.length
    ? await tx.query.product.findMany({
        where: { id: { in: ids } },
        columns: { id: true, status: true },
        with: {
          translations: {
            columns: { locale: true, name: true, slug: true },
            orderBy: { locale: "asc" },
          },
        },
      })
    : [];
  return packs.map((bundle) => ({ slot: { bundle } }));
}

const packsOf = (
  holders: {
    slot: {
      bundle: Omit<Holder, "translations"> & {
        translations: (Translated & { name: string; slug: string })[];
      };
    };
  }[],
) =>
  [
    ...new Map(
      holders.map(({ slot: { bundle } }) => [bundle.id, bundle]),
    ).values(),
  ]
    .toSorted((a, b) => a.id.localeCompare(b.id))
    .map(({ translations, ...bundle }): Holder => ({
      ...bundle,
      translations: Object.fromEntries(
        translations.map(({ locale, ...text }) => [locale, text]),
      ),
    }));

export async function bySlug(
  tx: Tx,
  {
    slug,
    locale,
    status: productStatus,
    pool,
  }: {
    slug: string;
    locale: languageCode;
    pool?: string;
    status?: ProductModel.productStatus;
  },
) {
  const unavailable = await availableLocale(tx, locale);
  if (unavailable) {
    return unavailable;
  }
  const product = await find({ slug, locale, status: productStatus, pool }, tx);
  if (product) {
    return product;
  }
  const [moved] = await tx
    .select({ id: productSlugRedirectTable.productId })
    .from(productSlugRedirectTable)
    .where(
      and(
        eq(productSlugRedirectTable.locale, locale),
        eq(productSlugRedirectTable.slug, slug),
      ),
    );
  if (moved) {
    return (
      (await find({ id: moved.id, status: productStatus, pool }, tx)) ??
      new ProductNotFound()
    );
  }
  const [translated] = await tx
    .select({ id: productTranslationTable.productId })
    .from(productTranslationTable)
    .innerJoin(
      productTable,
      eq(productTable.id, productTranslationTable.productId),
    )
    .where(
      and(
        eq(productTranslationTable.slug, slug),
        productStatus && eq(productTable.status, productStatus),
      ),
    )
    .orderBy(productTranslationTable.locale)
    .limit(1);
  return (
    (translated &&
      (await find({ id: translated.id, status: productStatus, pool }, tx))) ??
    new ProductNotFound()
  );
}
