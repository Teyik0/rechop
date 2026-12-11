import type { Tx } from "@spice-world/server/lib/db";
import { and, eq, inArray, sql } from "drizzle-orm";

import {
  collectionProductTable,
  productTable,
} from "../../../../drizzle/schema";
import { writeCartSelections } from "../../carts/helpers/selections";
import { VersionConflict } from "../../errors";
import { nameTexts, textByLocale } from "../../locales/helpers/translations";
import type { languageCode, textEdits } from "../../locales/model";
import { editedLocales } from "../../locales/model";
import { lockMemberships } from "../../products/helpers/collections";
import type { References } from "../../shared";
import { CollectionNotFound, CollectionProductNotFound } from "../errors";

export const collectionColumns = { organizationId: false } as const;

export const withItems = {
  items: {
    columns: { productId: true },
    orderBy: { position: "asc" },
  },
  translations: nameTexts,
} as const;

export const shape = ({
  items,
  translations,
  ...collection
}: {
  items: { productId: string }[];
  translations: { locale: languageCode; name: string }[];
  id: string;
  handle: string;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}) => ({
  ...collection,
  name: textByLocale(translations, "name"),
  productIds: items.map((item) => item.productId),
});

export async function find(id: string, tx: Pick<Tx, "query">) {
  const row = await tx.query.collection.findFirst({
    where: { id },
    columns: collectionColumns,
    with: withItems,
  });
  return row && shape(row);
}

export async function missingProducts(
  tx: Tx,
  productIds: string[] = [],
  field?: string,
) {
  if (!productIds.length) {
    return [];
  }
  const rows = await tx
    .select({ id: productTable.id })
    .from(productTable)
    .where(inArray(productTable.id, productIds))
    .orderBy(productTable.id)
    .for("key share");
  const found = new Set(rows.map((row) => row.id));
  const missing = productIds.filter((id) => !found.has(id));
  return missing.length ? [new CollectionProductNotFound(missing, field)] : [];
}

export async function staleCollection(tx: Tx, id: string, sent: number) {
  const changed = await find(id, tx);
  return changed
    ? new VersionConflict("collection", sent, changed.version)
    : new CollectionNotFound();
}

export async function setProducts(
  tx: Tx,
  collectionId: string,
  productIds: string[],
) {
  const { position, productId } = collectionProductTable;
  const inCollection = eq(collectionProductTable.collectionId, collectionId);
  const current = await tx
    .select({ productId, position })
    .from(collectionProductTable)
    .where(inCollection);
  const removed = current.filter((row) => !productIds.includes(row.productId));
  const kept = productIds.flatMap((id, index) =>
    current.some((row) => row.productId === id) ? [{ id, index }] : [],
  );
  const moved = kept.filter(
    ({ id, index }) =>
      current.find((row) => row.productId === id)?.position !== index,
  );
  const membership = (id: string) => ({ collectionId, productId: id });
  await lockMemberships(tx, [
    ...removed.map((row) => membership(row.productId)),
    ...moved.map(({ id }) => membership(id)),
  ]);
  if (removed.length) {
    const memberships = removed.map((row) => membership(row.productId));
    await writeCartSelections(tx, { drop: { memberships } });
    await tx.delete(collectionProductTable).where(
      and(
        inCollection,
        inArray(
          productId,
          removed.map((row) => row.productId),
        ),
      ),
    );
  }
  if (moved.length) {
    const keptOf = and(
      inCollection,
      inArray(
        productId,
        moved.map(({ id }) => id),
      ),
    );
    const above = Math.max(
      productIds.length,
      ...current.map((row) => row.position + 1),
    );
    await tx
      .update(collectionProductTable)
      .set({ position: sql`${position} + ${above}::int` })
      .where(keptOf);
    await tx
      .update(collectionProductTable)
      .set({
        position: sql`case ${sql.join(
          moved.map(
            ({ id, index }) =>
              sql`when ${productId} = ${id} then ${index}::int`,
          ),
          sql` `,
        )} end`,
      })
      .where(keptOf);
  }
  const added = productIds.flatMap((id, index) =>
    current.some((row) => row.productId === id)
      ? []
      : [{ collectionId, productId: id, position: index }],
  );
  if (added.length) {
    await tx.insert(collectionProductTable).values(added);
  }
}

export const membersAfter = (
  current: string[],
  { add = [], remove = [] }: References,
) => [
  ...current.filter((id) => !remove.includes(id)),
  ...add.filter((id) => !current.includes(id)),
];

export const moved = (
  current: string[],
  { products, ordered }: { products?: References; ordered?: string[] },
) => {
  const after = products ? membersAfter(current, products) : ordered;
  return after
    ? [
        ...current.filter((id) => !after.includes(id)),
        ...after.filter((id) => !current.includes(id)),
      ]
    : [];
};

export const unchanged = (
  current: { handle: string; productIds: string[] },
  {
    handle,
    productIds,
    translations = {},
  }: { handle?: string; productIds?: string[]; translations?: textEdits },
) =>
  (handle ?? current.handle) === current.handle &&
  (productIds ?? current.productIds).join() === current.productIds.join() &&
  editedLocales(translations).length === 0;
