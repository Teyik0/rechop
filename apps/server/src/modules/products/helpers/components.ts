import { db, SNAPSHOT } from "@spice-world/server/lib/db";
import { and, asc, eq, exists, ilike, ne, or } from "drizzle-orm";

import {
  productTable,
  productTranslationTable,
  productVariantTable,
} from "../../../../drizzle/schema";
import { nameTexts, textByLocale } from "../../locales/helpers/translations";
import { likePattern } from "../../shared";
import type * as ProductModel from "../model";
import { MAX_COMPONENT_HITS } from "../model";
import { availableOf, pickView, stateOf } from "./bundle-view";
import { componentTexts, pickableVariant } from "./queries";

export async function searchComponents({
  q,
}: ProductModel.componentsQuery): Promise<ProductModel.componentsResult> {
  const pattern = likePattern(q);
  return await db.transaction(async (tx) => {
    const named = tx
      .select({ id: productTranslationTable.productId })
      .from(productTranslationTable)
      .where(
        and(
          eq(productTranslationTable.productId, productTable.id),
          ilike(productTranslationTable.name, pattern),
        ),
      );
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
            or(exists(named), ilike(productVariantTable.sku, pattern)),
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
            product: {
              columns: { id: true, status: true },
              with: { translations: componentTexts },
            },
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
