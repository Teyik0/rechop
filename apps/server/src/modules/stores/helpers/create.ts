import type { Tx } from "@rechop/server/lib/db";

import { storeLocaleTable, storeTable } from "../../../../drizzle/schema";
import { lockLocales } from "../../locales/helpers/queries";
import { createLocation, poolSelling } from "../../locations/helpers/pools";
import {
  firstLocation,
  lockOrganization,
} from "../../locations/helpers/queries";
import { lockShelves, openShelf } from "../../products/helpers/shelf-fill";
import { StoreLocaleOffline } from "../errors";
import type * as StoreModel from "../model";
import { liveCodes } from "./locales";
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
    locations,
    newLocation,
    shipping = [],
  }: StoreModel.postBody,
) {
  await lockOrganization(tx);
  const live = liveCodes(await lockLocales(tx));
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
  const existing = locations ?? (newLocation ? [] : [await firstLocation(tx)]);
  const stockPoolId = await poolSelling(tx, [
    ...(newLocation ? [await createLocation(tx, newLocation)] : []),
    ...existing,
  ]);
  if (stockPoolId instanceof Error) {
    return stockPoolId;
  }
  if (lists.target) {
    await lockShelves(tx, [{ stockPoolId, priceListId: lists.target }]);
  }
  const placed = await placePrices(tx, currency, lists);
  if (placed instanceof Error) {
    return placed;
  }
  const { priceListId, unpriced } = placed;
  await openShelf(tx, { stockPoolId, priceListId, unpriced });
  await tx.insert(storeTable).values({
    id,
    name,
    handle,
    priceListId,
    currency,
    assortment: assortment ?? "ALL",
    stockPoolId,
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
