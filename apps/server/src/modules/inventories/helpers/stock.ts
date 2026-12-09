import type { Tx } from "@spice-world/server/lib/db";
import { eq } from "drizzle-orm";

import { inventoryTable } from "../../../../drizzle/schema";
import { available } from "../../products/helpers/listing";
import { InventoryNotFound } from "../errors";
import { productId } from "./queries";

export async function lockInventory(tx: Tx, id: string) {
  const [locked] = await tx
    .select({
      productId,
      name: inventoryTable.name,
      reserved: inventoryTable.reserved,
      available: available.mapWith(Number),
    })
    .from(inventoryTable)
    .where(eq(inventoryTable.id, id))
    .for("update");
  return locked ?? new InventoryNotFound();
}

export async function countStock(
  tx: Tx,
  id: string,
  onHand: number,
  before: number,
) {
  const [counted] = await tx
    .update(inventoryTable)
    .set({ onHand })
    .where(eq(inventoryTable.id, id))
    .returning({
      after: available.mapWith(Number),
      lowStockAt: inventoryTable.lowStockAt,
      productId,
    });
  return {
    id,
    before,
    after: counted?.after ?? before,
    lowStockAt: counted?.lowStockAt ?? 0,
    productId: counted?.productId ?? null,
  };
}
