import type { Tx } from "@rechop/server/lib/db";
import { and, inArray } from "drizzle-orm";

import {
  collectionTable,
  inventoryTable,
  localeTable,
  locationTable,
} from "../../../../drizzle/schema";
import { localeColumns } from "../../locales/helpers/queries";
import { translationProblems } from "../../locales/helpers/translations";
import type { languageCode } from "../../locales/model";
import { LocationUnknown } from "../../locations/errors";
import type { PricedVariants } from "../../price-lists/helpers/prices";
import { missingStores } from "../../price-lists/helpers/queries";
import {
  BundleCollectionNotFound,
  ProductCategoryNotFound,
  ProductCollectionNotFound,
  ReadyStockInBundle,
  StockNotFound,
} from "../errors";
import { isReadyStock } from "./ready";

const missingFrom = async (
  tx: Pick<Tx, "select">,
  table: typeof collectionTable | typeof inventoryTable | typeof locationTable,
  ids: string[],
) => {
  if (!ids.length) {
    return [];
  }
  const rows = await tx
    .select({ id: table.id })
    .from(table)
    .where(inArray(table.id, ids));
  const found = new Set(rows.map((row) => row.id));
  return ids.filter((id) => !found.has(id));
};

const readyStocks = async (tx: Pick<Tx, "select">, ids: string[]) =>
  ids.length
    ? (
        await tx
          .select({ id: inventoryTable.id })
          .from(inventoryTable)
          .where(
            and(
              inArray(inventoryTable.id, ids),
              isReadyStock(inventoryTable.id),
            ),
          )
      ).map(({ id }) => id)
    : [];

export async function missingReferences(
  tx: Pick<Tx, "select">,
  {
    category,
    categoryId,
    collectionIds = [],
    collectionsField,
    inventoryIds = [],
    locationId,
    offeredCollectionIds = [],
    prices,
    texts,
  }: {
    category?: unknown;
    categoryId?: string;
    collectionIds?: string[];
    collectionsField?: string;
    inventoryIds?: string[];
    locationId?: string;
    offeredCollectionIds?: string[];
    prices?: PricedVariants;
    texts?: { [code in languageCode]?: unknown };
  },
) {
  const [locales, collections, inventories, offered, ready, stores, locations] =
    await Promise.all([
      texts ? tx.select(localeColumns).from(localeTable) : [],
      missingFrom(tx, collectionTable, collectionIds),
      missingFrom(tx, inventoryTable, inventoryIds),
      missingFrom(tx, collectionTable, offeredCollectionIds),
      readyStocks(tx, inventoryIds),
      missingStores(tx, prices),
      missingFrom(tx, locationTable, locationId ? [locationId] : []),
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
    ...(ready.length ? [new ReadyStockInBundle(ready)] : []),
    ...stores,
    ...(locations.length ? [new LocationUnknown("locationId", locations)] : []),
  ];
}
