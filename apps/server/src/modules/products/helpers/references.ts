import { db } from "@spice-world/server/lib/db";
import { eq, inArray } from "drizzle-orm";

import {
  collectionTable,
  inventoryTable,
  localeTable,
  productTable,
  productVariantTable,
} from "../../../../drizzle/schema";
import { localeColumns } from "../../locales/helpers/queries";
import { translationProblems } from "../../locales/helpers/translations";
import type { languageCode } from "../../locales/model";
import {
  BundleItemInvalid,
  BundleItemNotFound,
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

const unfitItems = async (ids: string[]) => {
  if (!ids.length) {
    return { missing: [], bundled: [] };
  }
  const rows = await db
    .select({ id: productVariantTable.id, kind: productTable.kind })
    .from(productVariantTable)
    .innerJoin(productTable, eq(productTable.id, productVariantTable.productId))
    .where(inArray(productVariantTable.id, ids));
  const kinds = new Map(rows.map(({ id, kind }) => [id, kind]));
  return {
    missing: ids.filter((id) => !kinds.has(id)),
    bundled: ids.filter((id) => kinds.get(id) === "BUNDLE"),
  };
};

export async function missingReferences({
  category,
  categoryId,
  collectionIds = [],
  collectionsField,
  itemIds = [],
  inventoryIds = [],
  texts,
}: {
  category?: unknown;
  categoryId?: string;
  collectionIds?: string[];
  collectionsField?: string;
  itemIds?: string[];
  inventoryIds?: string[];
  texts?: { [code in languageCode]?: unknown };
}) {
  const [locales, collections, inventories, items] = await Promise.all([
    texts ? db.select(localeColumns).from(localeTable) : [],
    missingFrom(collectionTable, collectionIds),
    missingFrom(inventoryTable, inventoryIds),
    unfitItems([...new Set(itemIds)]),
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
    ...(items.missing.length ? [new BundleItemNotFound(items.missing)] : []),
    ...(items.bundled.length ? [new BundleItemInvalid(items.bundled)] : []),
  ];
}
