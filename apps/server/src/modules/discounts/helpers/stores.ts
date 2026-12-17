import type { Tx } from "@rechop/server/lib/db";
import { asc, eq, inArray } from "drizzle-orm";

import {
  discountAmountTable,
  discountStoreTable,
  storeTable,
} from "../../../../drizzle/schema";
import { StoreUnknown } from "../../stores/errors";
import type * as DiscountModel from "../model";

export async function lockOfferStores(
  tx: Pick<Tx, "select">,
  storeIds: string[] | null = null,
) {
  if (!storeIds) {
    return [];
  }
  const found = await tx
    .select({ id: storeTable.id })
    .from(storeTable)
    .where(inArray(storeTable.id, storeIds))
    .orderBy(asc(storeTable.id))
    .for("key share");
  const known = new Set(found.map(({ id }) => id));
  const missing = storeIds.filter((id) => !known.has(id));
  return missing.length ? [new StoreUnknown(missing, "storeIds")] : [];
}

export async function setReach(
  tx: Pick<Tx, "delete" | "insert">,
  discountId: string,
  {
    amounts = [],
    storeIds = null,
  }: Pick<DiscountModel.postBody, "amounts" | "storeIds">,
) {
  await tx
    .delete(discountAmountTable)
    .where(eq(discountAmountTable.discountId, discountId));
  await tx
    .delete(discountStoreTable)
    .where(eq(discountStoreTable.discountId, discountId));
  if (amounts.length) {
    await tx
      .insert(discountAmountTable)
      .values(amounts.map((amount) => ({ discountId, ...amount })));
  }
  if (storeIds) {
    await tx
      .insert(discountStoreTable)
      .values(storeIds.map((storeId) => ({ discountId, storeId })));
  }
}
