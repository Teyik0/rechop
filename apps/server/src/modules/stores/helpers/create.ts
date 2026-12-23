import type { Tx } from "@rechop/server/lib/db";

import { storeLocaleTable, storeTable } from "../../../../drizzle/schema";
import {
  createLocation,
  createPool,
  freePoolName,
  lockSoldPool,
} from "../../locations/helpers/pools";
import { lockOrganization } from "../../locations/helpers/queries";
import { lockShelves, openShelf } from "../../products/helpers/shelf-fill";
import { StoreLocaleOffline } from "../errors";
import type * as StoreModel from "../model";
import { lockLiveLocales } from "./locales";
import {
  lockPricedStore,
  lockPrices,
  placePrices,
  pricesProblems,
} from "./prices";
import { readStore } from "./queries";
import { addRates } from "./shipping";

export async function createStore(
  tx: Tx,
  organizationId: string,
  {
    name,
    handle,
    locales,
    defaultLocale,
    currency,
    prices,
    assortment,
    stockPoolId,
    locations,
    newLocation,
    shipping = [],
  }: StoreModel.postBody,
) {
  await lockOrganization(tx);
  const live = await lockLiveLocales(tx);
  const offline = locales.filter((code) => !live.has(code));
  if (offline.length > 0) {
    return new StoreLocaleOffline("locales", offline);
  }
  const id = Bun.randomUUIDv7();
  const plan = prices ?? {};
  const { source } = await lockPricedStore(tx, id, plan);
  const [problem] = pricesProblems(currency, undefined, plan, source);
  if (problem) {
    return problem;
  }
  const lists = await lockPrices(tx, undefined, plan, source);
  const pool = await lockSoldPool(tx, {
    locations,
    newLocation,
    stockPoolId,
  });
  if (pool instanceof Error) {
    return pool;
  }
  if (pool.id && lists.target) {
    await lockShelves(tx, [
      { stockPoolId: pool.id, priceListId: lists.target },
    ]);
  }
  const placed = await placePrices(tx, currency, lists);
  if (placed instanceof Error) {
    return placed;
  }
  const { priceListId, unpriced } = placed;
  const soldFrom =
    pool.id ??
    (await createPool(tx, await freePoolName(tx, name), [
      ...(newLocation ? [await createLocation(tx, newLocation)] : []),
      ...pool.locations,
    ]));
  await openShelf(tx, { stockPoolId: soldFrom, priceListId, unpriced });
  await tx.insert(storeTable).values({
    id,
    name,
    handle,
    priceListId,
    currency,
    assortment: assortment ?? "ALL",
    stockPoolId: soldFrom,
  });
  await tx.insert(storeLocaleTable).values(
    locales.map((locale) => ({
      storeId: id,
      locale,
      isDefault: locale === defaultLocale,
    })),
  );
  await addRates(tx, id, currency, shipping);
  const created = await readStore(tx, organizationId, id);
  return created as StoreModel.storeResult;
}
