import type { Tx } from "@rechop/server/lib/db";
import { currentTenant } from "@rechop/server/lib/db/tenant";
import { and, eq, isNotNull } from "drizzle-orm";

import {
  productTable,
  storeDomainTable,
  storeSiteTable,
} from "../../../../drizzle/schema";
import { currentSeller, readyToSell } from "../../legal/helpers/seller";
import { readPickups } from "../../locations/helpers/pickup";
import { taxSchemeOf } from "../../orders/helpers/taxes";
import { dashboardOf } from "../../organizations/helpers/dashboard";
import { ownAccount } from "../../payments/helpers/account";
import { storePricing } from "../../price-lists/helpers/queries";
import { sellsAny } from "../../products/helpers/queries";
import { LAUNCH_PLAN, LAUNCH_STEPS } from "../constants";
import type * as StoreModel from "../model";
import { carries } from "./assortment";
import { servedLocales } from "./queries";
import { readRates } from "./shipping";

type Store = Exclude<Awaited<ReturnType<typeof storePricing>>, Error>;

async function sellsPublished(tx: Tx, store: Store) {
  const [product] = await tx
    .select({ id: productTable.id })
    .from(productTable)
    .where(
      and(
        eq(productTable.status, "PUBLISHED"),
        carries(store, productTable.id),
      ),
    )
    .limit(1);
  return product !== undefined;
}

async function delivers(tx: Tx, storeId: string) {
  const payer = (await currentSeller(tx)) ?? { vatExempt: true };
  const [rate] = (await readRates(tx, [storeId])).get(storeId) ?? [];
  const ships =
    rate !== undefined &&
    !(
      (await taxSchemeOf(tx, storeId, payer, {
        country: rate.country,
      })) instanceof Error
    );
  if (ships) {
    return true;
  }
  const schemes = await Promise.all(
    (await readPickups(tx, storeId)).flatMap(({ address, id, times }) =>
      times.length > 0
        ? [taxSchemeOf(tx, storeId, payer, { ...address, pickupId: id })]
        : [],
    ),
  );
  return schemes.some((scheme) => !(scheme instanceof Error));
}

async function online(tx: Tx, storeId: string) {
  const [served] = await tx
    .select({ host: storeDomainTable.host })
    .from(storeDomainTable)
    .where(eq(storeDomainTable.storeId, storeId))
    .limit(1);
  if (served) {
    return true;
  }
  const [proven] = await tx
    .select({ host: storeSiteTable.host })
    .from(storeSiteTable)
    .where(
      and(
        eq(storeSiteTable.storeId, storeId),
        isNotNull(storeSiteTable.verifiedAt),
      ),
    )
    .limit(1);
  return proven !== undefined;
}

async function legally(tx: Tx, storeId: string) {
  const locales = await servedLocales(tx, storeId);
  const verdicts = await Promise.all(
    locales.map(async ({ code }) => ({
      locale: code,
      verdict: await readyToSell(tx, code),
    })),
  );
  const missing = verdicts.flatMap(({ locale, verdict }) =>
    verdict instanceof Error
      ? verdict.missing.map((what) => ({ locale, what }))
      : [],
  );
  return {
    seller: !missing.some(({ what }) => what === "SELLER"),
    missingTexts: missing.flatMap(({ locale, what }) =>
      what === "SELLER" ? [] : [{ kind: what, locale }],
    ),
  };
}

export async function readLaunch(
  tx: Tx,
  storeId: string,
): Promise<StoreModel.launch | undefined> {
  const store = await storePricing(tx, storeId);
  if (store instanceof Error) {
    return;
  }
  const page = await dashboardOf(currentTenant, tx);
  const legal = await legally(tx, storeId);
  const done: Record<StoreModel.launchStep["what"], boolean> = {
    PRODUCT: await sellsPublished(tx, store),
    PRICE: await sellsAny(tx, store),
    DELIVERY: await delivers(tx, storeId),
    SELLER: legal.seller,
    TEXTS: legal.missingTexts.length === 0,
    PAYMENTS: (await ownAccount(tx))?.status === "ACTIVE",
    SITE: await online(tx, storeId),
  };
  const steps = LAUNCH_STEPS.map((what) => ({
    what,
    done: done[what],
    who: LAUNCH_PLAN[what].who,
    url: page(LAUNCH_PLAN[what].screen),
  }));
  return {
    ready: steps.every((step) => step.done),
    steps,
    missingTexts: legal.missingTexts,
  };
}
