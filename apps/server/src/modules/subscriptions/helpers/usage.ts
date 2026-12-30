import type { Tx } from "@rechop/server/lib/db";
import { sql } from "drizzle-orm";

import { productTable, storeTable } from "../../../../drizzle/schema";
import { SKIP_MAX } from "../../constants";
import { PLANS } from "../constants";
import { planOf } from "./plan";

const countProducts = async (tx: Pick<Tx, "$count" | "select">, most: number) =>
  await tx.$count(
    sql`(${tx.select({ id: productTable.id }).from(productTable).limit(most)}) as counted`,
  );

export const countOwned = async (tx: Pick<Tx, "$count" | "select">) => ({
  stores: await tx.$count(storeTable),
  products: await countProducts(tx, SKIP_MAX),
});

export async function isCatalogFull(tx: Pick<Tx, "$count" | "select">) {
  const { products: max } = PLANS[await planOf(tx)];
  return max !== null && (await countProducts(tx, max)) >= max;
}
