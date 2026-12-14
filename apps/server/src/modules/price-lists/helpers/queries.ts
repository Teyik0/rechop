import type { Tx } from "@rechop/server/lib/db";
import { and, asc, eq, exists, inArray } from "drizzle-orm";
import type { HTTPError } from "elysia";

import {
  priceListTable,
  priceTable,
  productVariantTable,
  storeTable,
} from "../../../../drizzle/schema";
import { patchProblem } from "../../errors";
import { StoreNotFound, StoreUnknown } from "../../stores/errors";
import type * as PriceListModel from "../model";
import type { PricedVariants, StoreLists } from "./prices";
import { pricedStores, priceEditProblems, sharedPriceProblems } from "./prices";

export async function lockPriceLists(
  tx: Pick<Tx, "select">,
  ids: readonly string[],
) {
  const unique = [...new Set(ids)];
  if (unique.length) {
    await tx
      .select({ id: priceListTable.id })
      .from(priceListTable)
      .where(inArray(priceListTable.id, unique))
      .orderBy(asc(priceListTable.id))
      .for("key share");
  }
}

export async function lockPricedStores(
  tx: Pick<Tx, "select">,
  variants: PricedVariants = {},
): Promise<StoreLists | HTTPError> {
  const ids = pricedStores(variants);
  if (!ids.length) {
    return new Map();
  }
  const stores = await tx
    .select({ id: storeTable.id, priceListId: storeTable.priceListId })
    .from(storeTable)
    .where(inArray(storeTable.id, ids))
    .orderBy(asc(storeTable.id))
    .for("share");
  const lists = new Map(stores.map(({ id, priceListId }) => [id, priceListId]));
  const missing = ids.filter((id) => !lists.has(id));
  if (missing.length) {
    return new StoreUnknown(missing);
  }
  await lockPriceLists(tx, [...lists.values()]);
  const [conflict, ...more] = [
    ...sharedPriceProblems(variants, lists),
    ...(await savedPriceProblems(tx, lists, variants.update)),
  ];
  return conflict ? patchProblem([conflict, ...more]) : lists;
}

async function savedPriceProblems(
  tx: Pick<Tx, "select">,
  lists: StoreLists,
  update: PricedVariants["update"] = [],
) {
  const edits = update.flatMap(({ id, prices }) =>
    prices ? [{ id, prices }] : [],
  );
  if (!edits.length) {
    return [];
  }
  const saved = await tx
    .select({
      variantId: productVariantTable.id,
      priceListId: priceTable.priceListId,
      amount: priceTable.amount,
    })
    .from(productVariantTable)
    .leftJoin(
      priceTable,
      and(
        eq(priceTable.variantId, productVariantTable.id),
        inArray(priceTable.priceListId, [...new Set(lists.values())]),
      ),
    )
    .where(
      inArray(
        productVariantTable.id,
        edits.map(({ id }) => id),
      ),
    );
  return priceEditProblems(
    [...new Set(saved.map(({ variantId }) => variantId))].map((id) => ({
      id,
      prices: Object.fromEntries(
        [...lists].flatMap(([storeId, priceListId]) => {
          const amount = saved.find(
            (row) => row.variantId === id && row.priceListId === priceListId,
          )?.amount;
          return typeof amount === "number" ? [[storeId, amount]] : [];
        }),
      ),
    })),
    edits,
  );
}

export async function missingStores(
  tx: Pick<Tx, "select">,
  variants: PricedVariants = {},
) {
  const ids = pricedStores(variants);
  if (!ids.length) {
    return [];
  }
  const stores = await tx
    .select({ id: storeTable.id, priceListId: storeTable.priceListId })
    .from(storeTable)
    .where(inArray(storeTable.id, ids));
  const lists = new Map(stores.map(({ id, priceListId }) => [id, priceListId]));
  const missing = ids.filter((id) => !lists.has(id));
  return [
    ...(missing.length ? [new StoreUnknown(missing)] : []),
    ...sharedPriceProblems(variants, lists),
  ];
}

export async function storePricing(
  tx: Pick<Tx, "select">,
  storeId: string,
  locked = false,
): Promise<PriceListModel.ListPricing | StoreNotFound> {
  const read = tx
    .select({
      priceListId: storeTable.priceListId,
      currency: storeTable.currency,
    })
    .from(storeTable)
    .where(eq(storeTable.id, storeId));
  const [store] = locked ? await read.for("share") : await read;
  if (!store) {
    return new StoreNotFound();
  }
  if (locked) {
    await lockPriceLists(tx, [store.priceListId]);
  }
  return store;
}

export async function lockPricedVariants(
  tx: Pick<Tx, "select">,
  priceListIds: string[],
) {
  if (!priceListIds.length) {
    return;
  }
  await tx
    .select({ id: productVariantTable.id })
    .from(productVariantTable)
    .where(
      exists(
        tx
          .select({ variantId: priceTable.variantId })
          .from(priceTable)
          .where(
            and(
              eq(priceTable.variantId, productVariantTable.id),
              inArray(priceTable.priceListId, priceListIds),
            ),
          ),
      ),
    )
    .orderBy(asc(productVariantTable.id))
    .for("key share");
}
