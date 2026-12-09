import type { Tx } from "@spice-world/server/lib/db";
import { and, asc, eq, inArray, or, sql } from "drizzle-orm";

import {
  collectionProductTable,
  collectionTable,
} from "../../../../drizzle/schema";
import { writeCartSelections } from "../../carts/helpers/selections";
import { referenced } from "../../shared";

interface Membership {
  collectionId: string;
  productId: string;
}

export async function planCollections(
  tx: Tx,
  changes: { productId: string; add?: string[]; remove?: string[] }[],
) {
  const { collectionId, productId } = collectionProductTable;
  const involved = [
    ...new Set(changes.flatMap((change) => referenced(change))),
  ];
  if (!involved.length) {
    return { added: [], removed: [] };
  }
  await tx
    .select({ id: collectionTable.id })
    .from(collectionTable)
    .where(inArray(collectionTable.id, involved))
    .orderBy(asc(collectionTable.id))
    .for("update");
  const current: Membership[] = await tx
    .select({ productId, collectionId })
    .from(collectionProductTable)
    .where(
      and(
        inArray(
          productId,
          changes.map((change) => change.productId),
        ),
        inArray(collectionId, involved),
      ),
    );
  const isMember = (row: Membership) =>
    current.some(
      (member) =>
        member.productId === row.productId &&
        member.collectionId === row.collectionId,
    );
  const rowsOf = (change: { productId: string }, ids: string[] = []) =>
    ids.map((id) => ({ productId: change.productId, collectionId: id }));
  const removed = changes.flatMap((change) =>
    rowsOf(change, change.remove).filter(isMember),
  );
  await lockMemberships(tx, removed);
  return {
    added: changes.flatMap((change) =>
      rowsOf(change, change.add).filter((row) => !isMember(row)),
    ),
    removed,
  };
}

export async function lockMemberships(tx: Tx, memberships: Membership[]) {
  if (memberships.length) {
    await tx
      .select({ productId: collectionProductTable.productId })
      .from(collectionProductTable)
      .where(membersIn(memberships))
      .orderBy(
        asc(collectionProductTable.collectionId),
        asc(collectionProductTable.productId),
      )
      .for("update");
  }
}

const membersIn = (memberships: Membership[]) =>
  or(
    ...memberships.map((row) =>
      and(
        eq(collectionProductTable.productId, row.productId),
        eq(collectionProductTable.collectionId, row.collectionId),
      ),
    ),
  );

export async function applyCollections(
  tx: Tx,
  { added, removed }: Awaited<ReturnType<typeof planCollections>>,
) {
  const { collectionId, position } = collectionProductTable;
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
    await tx.delete(collectionProductTable).where(membersIn(removed));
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

export async function setCollections(
  tx: Tx,
  changes: { productId: string; add?: string[]; remove?: string[] }[],
) {
  const plan = await planCollections(tx, changes);
  if (plan.removed.length) {
    await writeCartSelections(tx, { drop: { memberships: plan.removed } });
  }
  await applyCollections(tx, plan);
}
