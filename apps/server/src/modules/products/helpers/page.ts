import type { Tx } from "@rechop/server/lib/db";
import { and, asc, desc, eq, exists, isNotNull, not, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { QueryBuilder } from "drizzle-orm/pg-core";

import {
  collectionProductTable,
  collectionTable,
  inventoryTable,
  productListingTable,
  productTable,
  productTranslationTable,
  shelfListingTable,
  variantInventoryTable,
} from "../../../../drizzle/schema";
import { leftIn } from "../../locations/helpers/queries";
import type * as ProductModel from "../model";
import { available, stockRatio } from "./listing";
import type { StoreShelf } from "./queries";
import {
  joinStock,
  joinStore,
  listedProduct,
  listingFilters,
  listingOrder,
  sortsByPrice,
  sortsByStock,
  stockedIn,
  translatedIn,
} from "./queries";
import { ratioOf } from "./variant-states";

type PageQuery = Omit<ProductModel.getQuery, "sortBy"> & {
  sortBy?: ProductModel.getQuery["sortBy"] | ProductModel.publicQuery["sortBy"];
};

interface Scope {
  live: boolean;
  store?: StoreShelf;
}

const matching = (
  tx: Tx,
  query: PageQuery,
  { store, live }: Scope,
  where?: SQL,
) => {
  const { locale, collection, sortBy, stock } = query;
  const page = tx
    .select({ id: productTable.id })
    .from(productTable)
    .innerJoin(productTranslationTable, translatedIn(locale))
    .where(and(listingFilters({ ...query, store }), where))
    .$dynamic();
  joinStore(page, {
    shelf: live ? store : undefined,
    store: sortsByPrice(sortBy) ? store : undefined,
  });
  joinStock(page, stock, store);
  if (collection) {
    page
      .innerJoin(
        collectionProductTable,
        eq(collectionProductTable.productId, productTable.id),
      )
      .innerJoin(
        collectionTable,
        and(
          eq(collectionTable.id, collectionProductTable.collectionId),
          eq(collectionTable.handle, collection),
        ),
      );
  }
  return page;
};

const bounds = ({ skip = 0, take = 25 }: PageQuery) => ({ skip, take });

async function stockSortedIds(
  tx: Tx,
  query: PageQuery,
  sortBy: "stock" | "level",
  store: StoreShelf,
) {
  const { skip, take } = bounds(query);
  const scope = { store, live: false };
  const filtered = query.stock !== undefined && query.stock !== "untracked";
  const sold = () => {
    const page = matching(tx, query, scope);
    if (!filtered) {
      page.innerJoin(shelfListingTable, stockedIn(store));
    }
    return page;
  };
  const first = await sold()
    .orderBy(...listingOrder(sortBy, query.sortDir, { pooled: true }))
    .limit(take)
    .offset(skip);
  if (filtered || first.length === take) {
    return first;
  }
  const before =
    first.length || !skip
      ? skip + first.length
      : await tx.$count(sold().limit(skip).as("sold"));
  const rest = await matching(
    tx,
    query,
    scope,
    not(
      exists(
        new QueryBuilder()
          .select({ id: shelfListingTable.productId })
          .from(shelfListingTable)
          .where(stockedIn(store)),
      ),
    ),
  )
    .orderBy((query.sortDir === "desc" ? desc : asc)(productTable.id))
    .limit(take - first.length)
    .offset(Math.max(skip - before, 0));
  return [...first, ...rest];
}

export async function pageIds(tx: Tx, query: PageQuery, scope: Scope) {
  const { collection, sortBy, sortDir, stock } = query;
  const { skip, take } = bounds(query);
  const { store, live } = scope;
  if (store && (sortBy === "stock" || sortBy === "level")) {
    const rows = await stockSortedIds(tx, query, sortBy, store);
    return rows.map(({ id }) => id);
  }
  const page = matching(tx, query, scope);
  if (sortsByStock(sortBy) && !stock) {
    page.innerJoin(productListingTable, listedProduct);
  }
  const rows = await page
    .orderBy(
      ...listingOrder(sortBy ?? (collection ? "position" : "name"), sortDir, {
        unpriced: !live,
      }),
    )
    .limit(take)
    .offset(skip);
  return rows.map(({ id }) => id);
}

export const stockFigures = (
  tx: Pick<Tx, "select">,
  store: StoreShelf | undefined,
) => {
  const left = store ? leftIn(store.stockPoolId, inventoryTable.id) : available;
  const { totalStock } = productListingTable;
  const total = tx
    .select({ value: sql`sum(${left})::bigint` })
    .from(inventoryTable)
    .where(
      and(
        eq(inventoryTable.productId, productTable.id),
        exists(
          tx
            .select({ id: variantInventoryTable.variantId })
            .from(variantInventoryTable)
            .where(
              and(
                eq(variantInventoryTable.inventoryId, inventoryTable.id),
                eq(variantInventoryTable.productId, productTable.id),
              ),
            ),
        ),
      ),
    );
  return {
    totalStock: store
      ? sql<
          number | null
        >`case when ${isNotNull(totalStock)} then ${total} end`.mapWith(
          totalStock,
        )
      : totalStock,
    lowestStock: sql<ProductModel.productListItem["lowestStock"]>`${tx
      .select({
        value: sql`json_build_object('available', ${left}, 'lowStockAt', ${inventoryTable.lowStockAt}, 'dimension', ${inventoryTable.dimension})`,
      })
      .from(inventoryTable)
      .where(eq(inventoryTable.productId, productTable.id))
      .orderBy(store ? ratioOf(left) : stockRatio, inventoryTable.id)
      .limit(1)}`,
  };
};
