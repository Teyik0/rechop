import type { Tx } from "@spice-world/server/lib/db";
import { db } from "@spice-world/server/lib/db";
import { eq, inArray } from "drizzle-orm";

import {
  collectionProductTable,
  productTable,
} from "../../../../drizzle/schema";

export const withItems = {
  items: {
    columns: { productId: true },
    orderBy: { position: "asc" },
  },
  translations: {
    columns: { locale: true, handle: true, name: true },
    orderBy: { locale: "asc" },
  },
} as const;

export const shape = ({
  items,
  translations,
  ...collection
}: {
  items: { productId: string }[];
  translations: { locale: string; handle: string; name: string }[];
  id: string;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}) => ({
  ...collection,
  translations: Object.fromEntries(
    translations.map(({ locale, ...text }) => [locale, text]),
  ),
  productIds: items.map((item) => item.productId),
});

export async function find(id: string, tx: Tx | typeof db = db) {
  const row = await tx.query.collection.findFirst({
    where: { id },
    with: withItems,
  });
  return row && shape(row);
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
