import type { Tx } from "@spice-world/server/lib/db";
import { and, asc, eq, inArray, or, sql } from "drizzle-orm";

import {
  collectionProductTable,
  collectionTable,
} from "../../../../drizzle/schema";

interface Membership {
  collectionId: string;
  productId: string;
}

export async function setCollections(
  tx: Tx,
  wanted: { productId: string; collectionIds: string[] }[],
) {
  const { collectionId, position, productId } = collectionProductTable;
  const productIds = wanted.map((entry) => entry.productId);
  const memberships = async (): Promise<Membership[]> =>
    productIds.length
      ? await tx
          .select({ productId, collectionId })
          .from(collectionProductTable)
          .where(inArray(productId, productIds))
      : [];
  const involved = new Set([
    ...wanted.flatMap((entry) => entry.collectionIds),
    ...(await memberships()).map((row) => row.collectionId),
  ]);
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
  const isMember = (row: Membership) =>
    current.some(
      (member) =>
        member.productId === row.productId &&
        member.collectionId === row.collectionId,
    );
  const added = wanted.flatMap((entry) =>
    entry.collectionIds
      .map((id) => ({ productId: entry.productId, collectionId: id }))
      .filter((row) => !isMember(row)),
  );
  const removed = current.filter(
    (row) =>
      !wanted
        .find((entry) => entry.productId === row.productId)
        ?.collectionIds.includes(row.collectionId),
  );
  const changed = new Set(
    [...added, ...removed].map((row) => row.collectionId),
  );
  if (!changed.size) {
    return;
  }
  await tx
    .update(collectionTable)
    .set({ version: sql`${collectionTable.version} + 1` })
    .where(inArray(collectionTable.id, [...changed]));
  if (removed.length) {
    await tx
      .delete(collectionProductTable)
      .where(
        or(
          ...removed.map((row) =>
            and(
              eq(productId, row.productId),
              eq(collectionId, row.collectionId),
            ),
          ),
        ),
      );
  }
  if (!added.length) {
    return;
  }
  const tails = await tx
    .select({ collectionId, next: sql<number>`max(${position}) + 1` })
    .from(collectionProductTable)
    .where(
      inArray(collectionId, [...new Set(added.map((row) => row.collectionId))]),
    )
    .groupBy(collectionId);
  const next = new Map(tails.map((tail) => [tail.collectionId, tail.next]));
  await tx.insert(collectionProductTable).values(
    added.map((row) => {
      const at = next.get(row.collectionId) ?? 0;
      next.set(row.collectionId, at + 1);
      return { ...row, position: at };
    }),
  );
}
