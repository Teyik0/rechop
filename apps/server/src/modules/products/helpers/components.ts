import type { Tx } from "@rechop/server/lib/db";
import { and, asc, eq, ilike, inArray, ne, sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";

import {
  attributeValueToProductVariantTable,
  attributeValueTranslationTable,
  collectionProductTable,
  productTable,
  productTranslationTable,
  productVariantTable,
} from "../../../../drizzle/schema";
import { nameTexts, textByLocale } from "../../locales/helpers/translations";
import { likePattern } from "../../shared";
import { SEARCH_WORDS } from "../constants";
import type * as ProductModel from "../model";
import { MAX_COMPONENT_HITS } from "../model";
import { availableOf, pickView, stateOf } from "./bundle-view";
import { componentProduct, pickableVariant } from "./queries";
import { isReadyStock } from "./ready";

const wordMatches = (tx: Tx, q: string) =>
  q
    .split(SEARCH_WORDS)
    .filter(Boolean)
    .map((term) => {
      const like = likePattern(term);
      return inArray(
        productVariantTable.id,
        tx
          .select({ id: productVariantTable.id })
          .from(productVariantTable)
          .where(
            inArray(
              productVariantTable.productId,
              tx
                .select({ id: productTranslationTable.productId })
                .from(productTranslationTable)
                .where(ilike(productTranslationTable.name, like)),
            ),
          )
          .union(
            tx
              .select({ id: productVariantTable.id })
              .from(productVariantTable)
              .where(ilike(productVariantTable.sku, like)),
          )
          .union(
            tx
              .select({ id: attributeValueToProductVariantTable.b })
              .from(attributeValueToProductVariantTable)
              .innerJoin(
                attributeValueTranslationTable,
                eq(
                  attributeValueTranslationTable.attributeValueId,
                  attributeValueToProductVariantTable.a,
                ),
              )
              .where(ilike(attributeValueTranslationTable.value, like)),
          ),
      );
    });

const notReady = {
  RAW: (stock: { id: AnyPgColumn }) => sql`not ${isReadyStock(stock.id)}`,
};

export async function searchComponents(
  tx: Tx,
  query: ProductModel.componentsQuery,
): Promise<ProductModel.componentsResult> {
  const offset = "ids" in query ? 0 : (query.skip ?? 0);
  const filters =
    "ids" in query
      ? {
          variants: [inArray(productVariantTable.id, query.ids)],
          stocks: { id: { in: query.ids }, ...notReady },
          collections: { id: { in: query.ids } },
        }
      : {
          variants: wordMatches(tx, query.q),
          stocks: { name: { ilike: likePattern(query.q) }, ...notReady },
          collections: {
            translations: { name: { ilike: likePattern(query.q) } },
          },
        };
  const [hits, stocks, collections] = await Promise.all([
    tx
      .select({ id: productVariantTable.id })
      .from(productVariantTable)
      .innerJoin(
        productTable,
        eq(productTable.id, productVariantTable.productId),
      )
      .where(
        and(
          eq(productTable.kind, "SINGLE"),
          ne(productTable.status, "ARCHIVED"),
          ...filters.variants,
        ),
      )
      .orderBy(asc(productVariantTable.productId), asc(productVariantTable.id))
      .offset(offset)
      .limit(MAX_COMPONENT_HITS + 1),
    tx.query.inventory.findMany({
      columns: {
        id: true,
        name: true,
        onHand: true,
        reserved: true,
        lowStockAt: true,
      },
      where: filters.stocks,
      with: {
        product: { columns: { id: true }, with: { translations: nameTexts } },
      },
      orderBy: { name: "asc", id: "asc" },
      offset,
      limit: MAX_COMPONENT_HITS + 1,
    }),
    tx.query.collection.findMany({
      columns: { id: true },
      where: filters.collections,
      with: { translations: nameTexts },
      extras: {
        highestTaxRate: ({ id }) =>
          sql<ProductModel.taxRate | null>`(select max(${productTable.taxRate}) from ${collectionProductTable} inner join ${productTable} on ${productTable.id} = ${collectionProductTable.productId} where ${collectionProductTable.collectionId} = ${id} and ${productTable.status} = 'PUBLISHED' and ${productTable.kind} = 'SINGLE')`,
      },
      orderBy: { id: "asc" },
      offset,
      limit: MAX_COMPONENT_HITS + 1,
    }),
  ]);
  const shown = hits.slice(0, MAX_COMPONENT_HITS);
  const variants = shown.length
    ? await tx.query.productVariant.findMany({
        ...pickableVariant,
        where: { id: { in: shown.map(({ id }) => id) } },
        with: {
          ...pickableVariant.with,
          product: componentProduct,
        },
      })
    : [];
  const found = new Map(variants.map((variant) => [variant.id, variant]));
  return {
    variants: shown.flatMap(({ id }) => {
      const variant = found.get(id);
      return variant?.product
        ? [
            {
              ...pickView(variant, variant.product),
              available: availableOf(variant.stock),
            },
          ]
        : [];
    }),
    stocks: stocks
      .slice(0, MAX_COMPONENT_HITS)
      .map(({ id, name, onHand, reserved, lowStockAt, product }) => ({
        inventoryId: id,
        name,
        owner: product ? textByLocale(product.translations, "name") : null,
        available: onHand - reserved,
        stockState: stateOf(onHand - reserved, onHand - reserved <= lowStockAt),
      })),
    collections: collections
      .slice(0, MAX_COMPONENT_HITS)
      .map(({ id, translations, highestTaxRate }) => ({
        collectionId: id,
        highestTaxRate,
        name: textByLocale(translations, "name"),
      })),
    more: [hits, stocks, collections].some(
      (list) => list.length > MAX_COMPONENT_HITS,
    ),
  };
}
