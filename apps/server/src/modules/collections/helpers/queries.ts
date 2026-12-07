import type { Tx } from "@spice-world/server/lib/db";
import { db } from "@spice-world/server/lib/db";
import { eq, inArray } from "drizzle-orm";

import {
  collectionProductTable,
  productTable,
} from "../../../../drizzle/schema";
import { VersionConflict } from "../../errors";
import { nameTexts, textByLocale } from "../../locales/helpers/translations";
import type { languageCode, textEdits } from "../../locales/model";
import { editedLocales } from "../../locales/model";
import type { References } from "../../shared";
import { CollectionNotFound, CollectionProductNotFound } from "../errors";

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

export async function find(id: string, tx: Tx | typeof db = db) {
  const row = await tx.query.collection.findFirst({
    where: { id },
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

export const membersAfter = (
  current: string[],
  { add = [], remove = [] }: References,
) => [
  ...current.filter((id) => !remove.includes(id)),
  ...add.filter((id) => !current.includes(id)),
];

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
