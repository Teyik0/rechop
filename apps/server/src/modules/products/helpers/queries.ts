import type { Tx } from "@spice-world/server/lib/db";
import { db } from "@spice-world/server/lib/db";
import {
  and,
  asc,
  EmptyFilter,
  eq,
  exists,
  ilike,
  inArray,
  notExists,
  or,
  sql,
} from "drizzle-orm";

import {
  bundleItemTable,
  imageTable,
  inventoryTable,
  productListingTable,
  productTable,
  productTranslationTable,
  productVariantTable,
  variantInventoryTable,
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
import { likePattern } from "../../shared";
import { ProductNotFound } from "../errors";
import type * as ProductModel from "../model";
import { variantLabel } from "./variants";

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

export const listingFilters = ({
  locale,
  name,
  status: productStatus,
  kind,
  contains,
  categories,
  stock,
  untranslated,
}: Pick<
  ProductModel.getQuery,
  | "locale"
  | "name"
  | "status"
  | "kind"
  | "contains"
  | "categories"
  | "stock"
  | "untranslated"
>) =>
  and(
    productStatus && eq(productTable.status, productStatus),
    kind && eq(productTable.kind, kind),
    contains
      ? exists(
          db
            .select({ productId: bundleItemTable.productId })
            .from(bundleItemTable)
            .where(
              and(
                eq(bundleItemTable.itemProductId, contains),
                eq(bundleItemTable.productId, productTable.id),
              ),
            ),
        )
      : undefined,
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

export const searchItems = ({
  locale,
  q,
  skip,
  take,
}: ProductModel.itemsQuery) => {
  const pattern = q && likePattern(q);
  return db
    .select({
      variantId: productVariantTable.id,
      productId: productTable.id,
      productName: productTranslationTable.name,
      variantName: variantLabel(locale),
      sku: productVariantTable.sku,
      price: productVariantTable.price,
      image: sql<string | null>`(${db
        .select({ urlThumb: imageTable.urlThumb })
        .from(imageTable)
        .where(eq(imageTable.productId, productTable.id))
        .orderBy(imageTable.position)
        .limit(1)})`,
      available: sql<number | null>`(${db
        .select({
          units: sql`min((${inventoryTable.onHand} - ${inventoryTable.reserved}) / ${variantInventoryTable.quantityPerUnit})`,
        })
        .from(variantInventoryTable)
        .innerJoin(
          inventoryTable,
          eq(inventoryTable.id, variantInventoryTable.inventoryId),
        )
        .where(
          eq(variantInventoryTable.variantId, productVariantTable.id),
        )})`.mapWith((units) => (units === null ? null : Number(units))),
      stock: sql<ProductModel.itemHit["stock"]>`(${db
        .select({
          draws: sql`coalesce(json_agg(json_build_object('inventoryId', ${variantInventoryTable.inventoryId}, 'quantityPerUnit', ${variantInventoryTable.quantityPerUnit}, 'available', ${inventoryTable.onHand} - ${inventoryTable.reserved}) order by ${variantInventoryTable.inventoryId}), '[]')`,
        })
        .from(variantInventoryTable)
        .innerJoin(
          inventoryTable,
          eq(inventoryTable.id, variantInventoryTable.inventoryId),
        )
        .where(eq(variantInventoryTable.variantId, productVariantTable.id))})`,
    })
    .from(productVariantTable)
    .innerJoin(productTable, eq(productTable.id, productVariantTable.productId))
    .innerJoin(productTranslationTable, translatedIn(locale))
    .where(
      and(
        eq(productTable.kind, "STANDARD"),
        pattern
          ? or(
              ilike(productTranslationTable.name, pattern),
              ilike(productVariantTable.sku, pattern),
            )
          : undefined,
      ),
    )
    .orderBy(asc(productTranslationTable.name), asc(productVariantTable.id))
    .offset(skip ?? 0)
    .limit(take ?? 20);
};

export async function find(
  {
    status: productStatus,
    ...key
  }: ProductKey & { status?: ProductModel.productStatus },
  tx: Tx | typeof db = db,
) {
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
        },
        orderBy: { id: "asc" },
        with: {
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
          items: {
            columns: { itemId: true, quantity: true },
            orderBy: { position: "asc" },
            with: {
              item: {
                columns: { sku: true, price: true },
                with: {
                  product: {
                    columns: { id: true, status: true, categoryId: true },
                    with: {
                      translations: {
                        columns: { locale: true, name: true, slug: true },
                        orderBy: { locale: "asc" },
                      },
                      images: {
                        columns: { urlThumb: true, urlMedium: true },
                        orderBy: { position: "asc" },
                        limit: 1,
                      },
                    },
                  },
                  attributeValues: {
                    columns: { id: true, attributeId: true },
                    orderBy: { id: "asc" },
                    with: { translations: valueTexts },
                  },
                  stock: {
                    columns: { inventoryId: true, quantityPerUnit: true },
                    with: {
                      inventory: {
                        columns: {
                          productId: true,
                          onHand: true,
                          reserved: true,
                          lowStockAt: true,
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
  const { collections, listing, translations, category, ...columns } = product;
  const inventories = new Map(
    product.variants.flatMap(({ stock }) =>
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
    ...columns,
    ...listing,
    translations: Object.fromEntries(
      translations.map(({ locale, ...text }) => [locale, text]),
    ),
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
    collectionIds: collections.map((c) => c.collectionId),
    inventories: [...inventories.values()].toSorted((a, b) =>
      a.id.localeCompare(b.id),
    ),
    variants: product.variants.map(
      ({ stock, items, attributeValues, ...variant }) => {
        const drawn = [
          ...Map.groupBy(
            [
              ...stock.map((link) => ({
                ...link,
                owned: link.inventory.productId === product.id,
              })),
              ...items.flatMap(({ quantity, item }) =>
                item.stock.map((link) => ({
                  ...link,
                  quantityPerUnit: quantity * link.quantityPerUnit,
                  owned: link.inventory.productId === item.product.id,
                })),
              ),
            ],
            (link) => link.inventoryId,
          ).values(),
        ].map((links) => ({
          ...(links[0] as (typeof links)[number]).inventory,
          quantityPerUnit: links.reduce(
            (sum, link) => sum + link.quantityPerUnit,
            0,
          ),
          owned: links.some((link) => link.owned),
        }));
        const units = unitsOf(drawn);
        return {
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
          items: items.length
            ? items.map(
                ({
                  itemId,
                  quantity,
                  item: {
                    product: owner,
                    sku,
                    price,
                    stock: links,
                    attributeValues: values,
                  },
                }) => ({
                  variantId: itemId,
                  productId: owner.id,
                  quantity,
                  productName: textByLocale(owner.translations, "name"),
                  productSlug:
                    owner.status === "PUBLISHED"
                      ? textByLocale(owner.translations, "slug")
                      : null,
                  productCategoryId: owner.categoryId,
                  sku,
                  price,
                  image: owner.images[0] ?? null,
                  available: unitsOf(
                    links.map(({ quantityPerUnit, inventory }) => ({
                      ...inventory,
                      quantityPerUnit,
                    })),
                  ),
                  stock: links.map(
                    ({ inventoryId, quantityPerUnit, inventory }) => ({
                      inventoryId,
                      quantityPerUnit,
                      available: inventory.onHand - inventory.reserved,
                    }),
                  ),
                  attributeValues: values.map(
                    ({ translations: texts, ...value }) => ({
                      ...value,
                      value: textByLocale(texts, "value"),
                    }),
                  ),
                }),
              )
            : null,
          available: units,
          stockState: variantState(
            units,
            drawn.some(
              ({ owned, onHand, reserved, lowStockAt }) =>
                owned && onHand - reserved <= lowStockAt,
            ),
          ),
        };
      },
    ),
  };
}

const unitsOf = (
  drawn: { onHand: number; reserved: number; quantityPerUnit: number }[],
) =>
  drawn.length
    ? Math.min(
        ...drawn.map(({ quantityPerUnit, onHand, reserved }) =>
          Math.floor((onHand - reserved) / quantityPerUnit),
        ),
      )
    : null;

const variantState = (
  units: number | null,
  low: boolean,
): InventoryModel.stockState => {
  if (units === 0) {
    return "out";
  }
  return low ? "low" : "in";
};
