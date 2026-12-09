import type { Tx } from "@spice-world/server/lib/db";
import { db } from "@spice-world/server/lib/db";
import {
  and,
  EmptyFilter,
  eq,
  exists,
  gt,
  inArray,
  notExists,
  or,
  sql,
} from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import {
  bundleSlotOptionTable,
  bundleSlotTable,
  productListingTable,
  productTable,
  productTranslationTable,
  productVariantTable,
} from "../../../../drizzle/schema";
import { VersionConflict } from "../../errors";
import type * as InventoryModel from "../../inventories/model";
import { inDefaultLocale } from "../../locales/helpers/queries";
import {
  nameTexts,
  textByLocale,
  valueTexts,
} from "../../locales/helpers/translations";
import type { languageCode } from "../../locales/model";
import { LANGUAGES } from "../../locales/model";
import { ProductNotFound } from "../errors";
import type * as ProductModel from "../model";

type ProductKey = { id: string } | { slug: string; locale: languageCode };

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
  db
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

const unsold = notExists(
  db
    .select({ id: bundleSlotOptionTable.id })
    .from(bundleSlotOptionTable)
    .innerJoin(
      bundleSlotTable,
      eq(bundleSlotTable.id, bundleSlotOptionTable.slotId),
    )
    .innerJoin(pack, eq(pack.id, bundleSlotTable.bundleProductId))
    .where(
      and(
        eq(bundleSlotOptionTable.componentVariantId, productVariantTable.id),
        eq(pack.status, "PUBLISHED"),
      ),
    ),
);

export const forSaleFilter = or(
  gt(productListingTable.variantCount, 0),
  notExists(bundleOnlyVariants()),
);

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
  stock,
  untranslated,
  bundleOnly,
  forSale,
}: Pick<
  ProductModel.getQuery,
  | "locale"
  | "name"
  | "status"
  | "categories"
  | "stock"
  | "untranslated"
  | "bundleOnly"
> & { kind?: ProductModel.productKind; forSale?: boolean }) =>
  and(
    productStatus && eq(productTable.status, productStatus),
    forSale ? forSaleFilter : undefined,
    bundleOnly
      ? exists(bundleOnlyVariants(bundleOnly === "unsold" ? unsold : undefined))
      : undefined,
    kind === "BUNDLE"
      ? sql`${productTable.id} = any(array(${db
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
    stock && eq(productListingTable.stockState, stock),
    untranslated
      ? notExists(
          db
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

export async function find(
  {
    status: productStatus,
    ...key
  }: ProductKey & { status?: ProductModel.productStatus },
  tx: Tx | typeof db = db,
): Promise<ProductModel.productResult | undefined> {
  const product = await tx.query.product.findFirst({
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
      images: { columns: { productId: false }, orderBy: { position: "asc" } },
      variants: {
        columns: {
          id: true,
          sku: true,
          price: true,
          currency: true,
          bundleOnly: true,
        },
        orderBy: { id: "asc" },
        with: {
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
                columns: { id: true },
                orderBy: { id: "asc" },
                with: {
                  variant: {
                    columns: {
                      id: true,
                      sku: true,
                      price: true,
                      productId: true,
                    },
                    with: {
                      product: {
                        columns: { id: true },
                        with: { translations: nameTexts },
                      },
                      attributeValues: {
                        columns: { id: true },
                        orderBy: { id: "asc" },
                        with: { translations: valueTexts },
                      },
                    },
                  },
                  inventory: { columns: { id: true, name: true } },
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
      listing: { columns: { productId: false, stockRatio: false } },
    },
  });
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
  const stocked = variants.map(({ stock, holders, ...variant }) => {
    const drawn = stock.map(({ quantityPerUnit, inventory }) => ({
      quantityPerUnit,
      productId: inventory.productId,
      quantity: inventory.onHand - inventory.reserved,
      lowStockAt: inventory.lowStockAt,
    }));
    const units = drawn.length
      ? Math.min(
          ...drawn.map(({ quantityPerUnit, quantity }) =>
            Math.floor(quantity / quantityPerUnit),
          ),
        )
      : null;
    return {
      ...variant,
      bundles: packsOf(holders),
      stock,
      available: units,
      stockState: variantState(
        units,
        drawn.some(
          ({ productId, quantity, lowStockAt }) =>
            (product.kind === "BUNDLE" || productId === product.id) &&
            quantity <= lowStockAt,
        ),
      ),
    };
  });
  if (shared.kind === "BUNDLE" || !category) {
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
          ...variant
        }) => {
          const resolved = slots.map(({ options, ...slot }) => ({
            ...slot,
            options: options.map(bundleOption),
          }));
          return {
            ...variant,
            value: resolved.reduce(
              (sum, slot) =>
                sum +
                slot.quantity *
                  slot.options.reduce(
                    (price, option) =>
                      "variantId" in option ? price + option.price : price,
                    0,
                  ),
              0,
            ),
            names: textByLocale(names, "name"),
            slots: resolved,
          };
        },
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
      ({ stock, attributeValues, names: _, slots: __, ...variant }) => ({
        ...variant,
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

type BundleOption =
  ProductModel.bundleResult["variants"][number]["slots"][number]["options"][number];

const labelsOf = (
  values: { translations: (Translated & { value: string })[] }[],
) => {
  const labels: { [code in languageCode]?: string } = {};
  for (const [code, value] of values.flatMap(({ translations }) =>
    translations.map(({ locale, value: text }) => [locale, text] as const),
  )) {
    labels[code] = labels[code] ? `${labels[code]} · ${value}` : value;
  }
  return Object.keys(labels).length ? labels : null;
};

function bundleOption({
  id,
  variant,
  inventory,
}: {
  id: string;
  variant: {
    id: string;
    sku: string | null;
    price: number;
    productId: string;
    product: { translations: (Translated & { name: string })[] } | null;
    attributeValues: { translations: (Translated & { value: string })[] }[];
  } | null;
  inventory: { id: string; name: string } | null;
}): BundleOption {
  if (variant) {
    return {
      id,
      variantId: variant.id,
      productId: variant.productId,
      productName: textByLocale(variant.product?.translations ?? [], "name"),
      label: labelsOf(variant.attributeValues),
      sku: variant.sku,
      price: variant.price,
    };
  }
  const stock = inventory as { id: string; name: string };
  return { id, inventoryId: stock.id, inventoryName: stock.name };
}

const variantState = (
  units: number | null,
  low: boolean,
): InventoryModel.stockState => {
  if (units === 0) {
    return "out";
  }
  return low ? "low" : "in";
};
