import type { Tx } from "@rechop/server/lib/db";
import { pgArray } from "@rechop/server/lib/db";
import { and, eq, sql } from "drizzle-orm";

import { categoryTable } from "../../../../drizzle/schema";

export const lastPosition = sql<number>`(select coalesce(max(${categoryTable.position}) + 1, 0) from ${categoryTable})`;

export async function reordered(
  tx: Pick<Tx, "select">,
  id: string,
  position: number | undefined,
) {
  if (position === undefined) {
    return;
  }
  const rows = await tx
    .select({ id: categoryTable.id, position: categoryTable.position })
    .from(categoryTable)
    .orderBy(categoryTable.id)
    .for("no key update");
  const current = rows
    .toSorted((a, b) => a.position - b.position)
    .map((category) => category.id);
  const next = current
    .filter((other) => other !== id)
    .toSpliced(position, 0, id);
  return next.indexOf(id) === current.indexOf(id) ? undefined : next;
}

export async function writeOrder(
  tx: Pick<Tx, "update">,
  order: string[] | undefined,
) {
  if (!order) {
    return;
  }
  await tx
    .update(categoryTable)
    .set({ position: sql`placed.position - 1` })
    .from(
      sql`unnest(${pgArray(order)}::uuid[]) with ordinality as placed(id, position)`,
    )
    .where(
      and(
        eq(categoryTable.id, sql`placed.id`),
        sql`${categoryTable.position} is distinct from placed.position - 1`,
      ),
    );
}
