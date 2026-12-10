import { db } from "@spice-world/server/lib/db";
import { inArray } from "drizzle-orm";

import {
  collectionTable,
  inventoryTable,
  localeTable,
} from "../../../../drizzle/schema";
import { localeColumns } from "../../locales/helpers/queries";
import { translationProblems } from "../../locales/helpers/translations";
import type { languageCode } from "../../locales/model";
import {
  BundleCollectionNotFound,
  ProductCategoryNotFound,
  ProductCollectionNotFound,
  StockNotFound,
} from "../errors";

const missingFrom = async (
  table: typeof collectionTable | typeof inventoryTable,
  ids: string[],
) => {
  if (!ids.length) {
    return [];
  }
  const rows = await db
    .select({ id: table.id })
    .from(table)
    .where(inArray(table.id, ids));
  const found = new Set(rows.map((row) => row.id));
  return ids.filter((id) => !found.has(id));
};

export async function missingReferences({
  category,
  categoryId,
  collectionIds = [],
  collectionsField,
  inventoryIds = [],
  offeredCollectionIds = [],
  texts,
}: {
  category?: unknown;
  categoryId?: string;
  collectionIds?: string[];
  collectionsField?: string;
  inventoryIds?: string[];
  offeredCollectionIds?: string[];
  texts?: { [code in languageCode]?: unknown };
}) {
  const [locales, collections, inventories, offered] = await Promise.all([
    texts ? db.select(localeColumns).from(localeTable) : [],
    missingFrom(collectionTable, collectionIds),
    missingFrom(inventoryTable, inventoryIds),
    missingFrom(collectionTable, offeredCollectionIds),
  ]);
  return [
    ...(texts
      ? translationProblems(locales, {
          edited: [{ field: "translations", texts }],
        })
      : []),
    ...(category instanceof Error && categoryId
      ? [new ProductCategoryNotFound([categoryId])]
      : []),
    ...(collections.length
      ? [new ProductCollectionNotFound(collections, collectionsField)]
      : []),
    ...(inventories.length ? [new StockNotFound(inventories)] : []),
    ...(offered.length ? [new BundleCollectionNotFound(offered)] : []),
  ];
}
