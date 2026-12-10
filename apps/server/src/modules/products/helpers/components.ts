import { db, SNAPSHOT } from "@spice-world/server/lib/db";
import { and, asc, eq, ilike, inArray, ne } from "drizzle-orm";

import {
  attributeValueToProductVariantTable,
  attributeValueTranslationTable,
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

export async function searchComponents({
  q,
}: ProductModel.componentsQuery): Promise<ProductModel.componentsResult> {
  const pattern = likePattern(q);
  return await db.transaction(async (tx) => {
    const matches = q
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
            ...matches,
          ),
        )
        .orderBy(
          asc(productVariantTable.productId),
          asc(productVariantTable.id),
        )
        .limit(MAX_COMPONENT_HITS),
      tx.query.inventory.findMany({
        columns: {
          id: true,
          name: true,
          onHand: true,
          reserved: true,
          lowStockAt: true,
        },
        where: { name: { ilike: pattern } },
        with: {
          product: { columns: { id: true }, with: { translations: nameTexts } },
        },
        orderBy: { name: "asc", id: "asc" },
        limit: MAX_COMPONENT_HITS,
      }),
      tx.query.collection.findMany({
        columns: { id: true },
        where: { translations: { name: { ilike: pattern } } },
        with: { translations: nameTexts },
        orderBy: { id: "asc" },
        limit: MAX_COMPONENT_HITS,
      }),
    ]);
    const variants = hits.length
      ? await tx.query.productVariant.findMany({
          ...pickableVariant,
          where: { id: { in: hits.map(({ id }) => id) } },
          with: {
            ...pickableVariant.with,
            product: componentProduct,
          },
        })
      : [];
    const found = new Map(variants.map((variant) => [variant.id, variant]));
    return {
      variants: hits.flatMap(({ id }) => {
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
      stocks: stocks.map(
        ({ id, name, onHand, reserved, lowStockAt, product }) => ({
          inventoryId: id,
          name,
          owner: product ? textByLocale(product.translations, "name") : null,
          available: onHand - reserved,
          stockState: stateOf(
            onHand - reserved,
            onHand - reserved <= lowStockAt,
          ),
        }),
      ),
      collections: collections.map(({ id, translations }) => ({
        collectionId: id,
        name: textByLocale(translations, "name"),
      })),
    };
  }, SNAPSHOT);
}
