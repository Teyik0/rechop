import type { Tx } from "@spice-world/server/lib/db";
import { db } from "@spice-world/server/lib/db";
import { and, EmptyFilter, eq, inArray, notExists, sql } from "drizzle-orm";

import {
  productListingTable,
  productTable,
  productTranslationTable,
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

export const listingFilters = ({
  locale,
  name,
  status: productStatus,
  categories,
  stock,
  untranslated,
}: Pick<
  ProductModel.getQuery,
  "locale" | "name" | "status" | "categories" | "stock" | "untranslated"
>) =>
  and(
    productStatus && eq(productTable.status, productStatus),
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
          components: {
            columns: { componentId: true, quantity: true },
            orderBy: { componentId: "asc" },
            with: {
              component: {
                columns: { sku: true },
                with: {
                  product: {
                    columns: { status: true, categoryId: true },
                    with: {
                      translations: {
                        columns: { locale: true, name: true, slug: true },
                        orderBy: { locale: "asc" },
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
      ({ stock, components, attributeValues, ...variant }) => {
        const drawn = [
          ...Map.groupBy(
            [
              ...stock,
              ...components.flatMap(({ quantity, component }) =>
                component.stock.map((link) => ({
                  ...link,
                  quantityPerUnit: quantity * link.quantityPerUnit,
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
        }));
        const units = drawn.length
          ? Math.min(
              ...drawn.map(({ quantityPerUnit, onHand, reserved }) =>
                Math.floor((onHand - reserved) / quantityPerUnit),
              ),
            )
          : null;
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
          components: components.length
            ? components.map(
                ({
                  componentId,
                  quantity,
                  component: { product: owner, sku, attributeValues: values },
                }) => ({
                  variantId: componentId,
                  quantity,
                  productName: textByLocale(owner.translations, "name"),
                  productSlug:
                    owner.status === "PUBLISHED"
                      ? textByLocale(owner.translations, "slug")
                      : null,
                  productCategoryId: owner.categoryId,
                  sku,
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
              ({ productId, onHand, reserved, lowStockAt }) =>
                productId === product.id && onHand - reserved <= lowStockAt,
            ),
          ),
        };
      },
    ),
  };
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
