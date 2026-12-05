import type { Tx } from "@spice-world/server/lib/db";
import { and, asc, eq, inArray, sql } from "drizzle-orm";

import {
  collectionProductTable,
  collectionTable,
} from "../../../../drizzle/schema";

export async function setCollections(
  tx: Tx,
  productId: string,
  collectionIds: string[],
) {
  const { collectionId, position } = collectionProductTable;
  const memberships = async () => {
    const rows = await tx
      .select({ collectionId })
      .from(collectionProductTable)
      .where(eq(collectionProductTable.productId, productId));
    return rows.map((row) => row.collectionId);
  };
  const involved = new Set([...collectionIds, ...(await memberships())]);
  if (!involved.size) {
    return;
  }
  await tx
    .select({ id: collectionTable.id })
    .from(collectionTable)
    .where(inArray(collectionTable.id, [...involved]))
    .orderBy(asc(collectionTable.id))
    .for("update");
  const current = await memberships();
  const added = collectionIds.filter((id) => !current.includes(id));
  const removed = current.filter((id) => !collectionIds.includes(id));
  const changed = [...added, ...removed];
  if (!changed.length) {
    return;
  }
  await tx
    .update(collectionTable)
    .set({ version: sql`${collectionTable.version} + 1` })
    .where(inArray(collectionTable.id, changed));
  await tx
    .delete(collectionProductTable)
    .where(
      and(
        eq(collectionProductTable.productId, productId),
        inArray(collectionId, removed),
      ),
    );
  if (!added.length) {
    return;
  }
  const tails = await tx
    .select({ collectionId, next: sql<number>`max(${position}) + 1` })
    .from(collectionProductTable)
    .where(inArray(collectionId, added))
    .groupBy(collectionId);
  await tx.insert(collectionProductTable).values(
    added.map((id) => ({
      collectionId: id,
      productId,
      position: tails.find((tail) => tail.collectionId === id)?.next ?? 0,
    })),
  );
}
