import type { Tx } from "@rechop/server/lib/db";
import { asc, eq, inArray, sql } from "drizzle-orm";

import {
  locationTable,
  stockPoolLocationTable,
  storeTable,
} from "../../../../drizzle/schema";
import { lockShelves, openShelf } from "../../products/helpers/shelf-fill";
import type { ShelfKey } from "../../products/helpers/variant-states";
import type { References } from "../../shared";
import { referenced } from "../../shared";
import { StoreUnknown } from "../../stores/errors";
import { LastStoreLocation } from "../errors";
import { poolSelling } from "./pools";
import { lockOrganization } from "./queries";

interface Seller extends ShelfKey {
  id: string;
  locations: string[];
  name: string;
}

export async function lockSellers(
  tx: Pick<Tx, "select">,
  locationId: string,
  stores: References,
): Promise<Seller[]> {
  const ids = referenced(stores);
  if (!ids.length) {
    return [];
  }
  await lockOrganization(tx);
  const sellers = await tx
    .select({
      id: storeTable.id,
      name: storeTable.name,
      priceListId: storeTable.priceListId,
      stockPoolId: storeTable.stockPoolId,
    })
    .from(storeTable)
    .where(inArray(storeTable.id, ids))
    .orderBy(asc(storeTable.id))
    .for("no key update");
  const listed = await tx
    .select({
      id: stockPoolLocationTable.locationId,
      stockPoolId: stockPoolLocationTable.stockPoolId,
    })
    .from(stockPoolLocationTable)
    .where(
      inArray(
        stockPoolLocationTable.stockPoolId,
        sellers.map(({ stockPoolId }) => stockPoolId),
      ),
    )
    .orderBy(
      asc(stockPoolLocationTable.priority),
      asc(stockPoolLocationTable.locationId),
    );
  const locked = await tx
    .select({ id: locationTable.id })
    .from(locationTable)
    .where(
      inArray(locationTable.id, [
        ...new Set([locationId, ...listed.map(({ id }) => id)]),
      ]),
    )
    .orderBy(asc(locationTable.id))
    .for("no key update");
  const known = new Set(locked.map(({ id }) => id));
  return sellers.map((seller) => ({
    ...seller,
    locations: listed.flatMap(({ id, stockPoolId }) =>
      stockPoolId === seller.stockPoolId && known.has(id) ? [id] : [],
    ),
  }));
}

export function planSellers(
  locationId: string,
  sellers: Seller[],
  { add = [], remove = [] }: References,
) {
  const unknown = (field: string, ids: string[]) => {
    const missing = ids.filter((id) => !sellers.some((one) => one.id === id));
    return missing.length ? [new StoreUnknown(missing, field)] : [];
  };
  const moved = sellers.flatMap(({ locations, ...seller }) => {
    const sells = locations.includes(locationId);
    if (add.includes(seller.id) === sells) {
      return [];
    }
    return {
      ...seller,
      locations: sells
        ? locations.filter((id) => id !== locationId)
        : [...locations, locationId],
    };
  });
  const emptied = moved.filter(({ locations }) => !locations.length);
  return {
    moved,
    problems: [
      ...unknown("stores.add", add),
      ...unknown("stores.remove", remove),
      ...(emptied.length
        ? [new LastStoreLocation(emptied.map(({ name }) => name))]
        : []),
    ],
  };
}

export async function moveSellers(tx: Tx, moved: Seller[]) {
  const pools = new Map<string, string>();
  for (const { locations } of moved) {
    const list = locations.join();
    if (!pools.has(list)) {
      // biome-ignore lint/performance/noAwaitInLoops: a transaction runs its statements one at a time
      const pool = await poolSelling(tx, locations);
      if (pool instanceof Error) {
        return pool;
      }
      pools.set(list, pool);
    }
  }
  const joins = moved.map(({ id, locations, priceListId, stockPoolId }) => ({
    from: { priceListId, stockPoolId },
    id,
    to: { priceListId, stockPoolId: pools.get(locations.join()) as string },
  }));
  if (joins.length) {
    await lockShelves(
      tx,
      joins.flatMap(({ from, to }) => [from, to]),
    );
  }
  for (const { to } of joins) {
    // biome-ignore lint/performance/noAwaitInLoops: a transaction runs its statements one at a time
    await openShelf(tx, { ...to, unpriced: false });
  }
  for (const { id, to } of joins) {
    // biome-ignore lint/performance/noAwaitInLoops: a transaction runs its statements one at a time
    await tx
      .update(storeTable)
      .set({
        stockPoolId: to.stockPoolId,
        version: sql`${storeTable.version} + 1`,
      })
      .where(eq(storeTable.id, id));
  }
}
