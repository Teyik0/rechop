import type { Tx } from "@spice-world/server/lib/db";
import { and, eq, inArray, isNotNull, notInArray, sql } from "drizzle-orm";

import {
  bundleSlotOptionTable,
  bundleSlotTable,
  productVariantTable,
  variantInventoryTable,
} from "../../../../drizzle/schema";
import { choiceVariants } from "./choice";
import { refreshListing, refreshPerUnit } from "./listing";

export async function refreshBundleStock(
  tx: Tx,
  bundleVariantIds: string[],
): Promise<string[]> {
  if (!bundleVariantIds.length) {
    return [];
  }
  const removed = await tx
    .delete(variantInventoryTable)
    .where(inArray(variantInventoryTable.variantId, bundleVariantIds))
    .returning({ inventoryId: variantInventoryTable.inventoryId });
  const choices = await choiceVariants(tx, bundleVariantIds);
  const drawn = tx
    .select({
      variantId: sql<string>`${bundleSlotTable.bundleVariantId}`.as(
        "variantId",
      ),
      productId: sql<string>`${bundleSlotTable.bundleProductId}`.as(
        "productId",
      ),
      inventoryId:
        sql<string>`coalesce(${variantInventoryTable.inventoryId}, ${bundleSlotOptionTable.inventoryId})`.as(
          "inventoryId",
        ),
      quantityPerUnit:
        sql<number>`${bundleSlotTable.quantity}::bigint * coalesce(${variantInventoryTable.quantityPerUnit}, 1)`.as(
          "quantityPerUnit",
        ),
    })
    .from(bundleSlotTable)
    .innerJoin(
      bundleSlotOptionTable,
      eq(bundleSlotOptionTable.slotId, bundleSlotTable.id),
    )
    .leftJoin(
      variantInventoryTable,
      eq(
        variantInventoryTable.variantId,
        bundleSlotOptionTable.componentVariantId,
      ),
    )
    .where(
      and(
        inArray(bundleSlotTable.bundleVariantId, bundleVariantIds),
        choices.length
          ? notInArray(bundleSlotTable.bundleVariantId, choices)
          : undefined,
      ),
    )
    .as("drawn");
  const added = await tx
    .insert(variantInventoryTable)
    .select(
      tx
        .select({
          variantId: drawn.variantId,
          inventoryId: drawn.inventoryId,
          productId: drawn.productId,
          quantityPerUnit: sql<number>`sum(${drawn.quantityPerUnit})`.as(
            "quantityPerUnit",
          ),
        })
        .from(drawn)
        .where(isNotNull(drawn.inventoryId))
        .groupBy(drawn.variantId, drawn.inventoryId, drawn.productId),
    )
    .returning({ inventoryId: variantInventoryTable.inventoryId });
  await refreshPerUnit(tx, [
    ...new Set([...removed, ...added].map((row) => row.inventoryId)),
  ]);
  const owners = await tx
    .selectDistinct({ productId: productVariantTable.productId })
    .from(productVariantTable)
    .where(inArray(productVariantTable.id, bundleVariantIds));
  return await refreshListing(
    tx,
    owners.map((owner) => owner.productId),
  );
}
