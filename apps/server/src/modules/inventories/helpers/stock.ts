import type { Tx } from "@rechop/server/lib/db";
import { and, eq } from "drizzle-orm";

import {
  inventoryLevelTable,
  inventoryTable,
} from "../../../../drizzle/schema";
import { moveLevels } from "../../locations/helpers/levels";
import { InsufficientStock } from "../../products/errors";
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

export async function levelAt(
  tx: Pick<Tx, "select">,
  inventoryId: string,
  locationId: string,
) {
  const [level] = await tx
    .select({
      onHand: inventoryLevelTable.onHand,
      reserved: inventoryLevelTable.reserved,
    })
    .from(inventoryLevelTable)
    .where(
      and(
        eq(inventoryLevelTable.inventoryId, inventoryId),
        eq(inventoryLevelTable.locationId, locationId),
      ),
    );
  return level ?? { onHand: 0, reserved: 0 };
}

export async function countStock(
  tx: Tx,
  id: string,
  locationId: string,
  count: number,
) {
  const level = await levelAt(tx, id, locationId);
  if (count < level.reserved) {
    return new InsufficientStock(
      "Fewer counted than the pending and paid orders still to ship from this location",
    );
  }
  return await moveLevels(
    tx,
    [
      {
        inventoryId: id,
        locationId,
        onHand: count - level.onHand,
        reserved: 0,
      },
    ],
    [id],
  );
}
