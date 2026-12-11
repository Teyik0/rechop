import { db } from "@spice-world/server/lib/db";
import { and, eq, inArray } from "drizzle-orm";

import {
  collectionTable,
  inventoryTable,
  localeTable,
  productTable,
} from "../../../../drizzle/schema";
import { localeColumns } from "../../locales/helpers/queries";
import { translationProblems } from "../../locales/helpers/translations";
import type { languageCode } from "../../locales/model";
import {
  BundleCollectionNotFound,
  ProductCategoryNotFound,
  ProductCollectionNotFound,
  ReadyStockInBundle,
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

const readyStocks = async (ids: string[]) =>
  ids.length
    ? (
        await db
          .select({ id: inventoryTable.id })
          .from(inventoryTable)
          .innerJoin(
            productTable,
            eq(productTable.id, inventoryTable.productId),
          )
          .where(
            and(
              inArray(inventoryTable.id, ids),
              eq(productTable.kind, "BUNDLE"),
            ),
          )
      ).map(({ id }) => id)
    : [];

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
  const [locales, collections, inventories, offered, ready] = await Promise.all(
    [
      texts ? db.select(localeColumns).from(localeTable) : [],
      missingFrom(collectionTable, collectionIds),
      missingFrom(inventoryTable, inventoryIds),
      missingFrom(collectionTable, offeredCollectionIds),
      readyStocks(inventoryIds),
    ],
  );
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
    ...(ready.length ? [new ReadyStockInBundle(ready)] : []),
  ];
}
