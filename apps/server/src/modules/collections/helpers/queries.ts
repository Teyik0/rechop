import type { Tx } from "@spice-world/server/lib/db";
import { db } from "@spice-world/server/lib/db";
import { eq, inArray } from "drizzle-orm";

import {
  collectionProductTable,
  productTable,
} from "../../../../drizzle/schema";

export async function find(id: string, tx: Tx | typeof db = db) {
  const row = await tx.query.collection.findFirst({
    where: { id },
    with: {
      items: { columns: { productId: true }, orderBy: { position: "asc" } },
    },
  });
  if (!row) {
    return;
  }
  const { items, ...collection } = row;
  return { ...collection, productIds: items.map((i) => i.productId) };
}

export async function setProducts(
  tx: Tx,
  collectionId: string,
  productIds: string[],
) {
  await tx
    .select({ id: productTable.id })
    .from(productTable)
    .where(inArray(productTable.id, productIds))
    .orderBy(productTable.id)
    .for("key share");
  await tx
    .delete(collectionProductTable)
    .where(eq(collectionProductTable.collectionId, collectionId));
  if (productIds.length) {
    await tx.insert(collectionProductTable).values(
      productIds.map((productId, position) => ({
        collectionId,
        productId,
        position,
      })),
    );
  }
}
