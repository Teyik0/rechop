import type { Tx } from "@rechop/server/lib/db";
import { sql } from "drizzle-orm";

import { storeOrderCounterTable } from "../../../../drizzle/schema";
import { FIRST_ORDER_NUMBER } from "../constants";

export async function nextOrderNumber(tx: Pick<Tx, "insert">, storeId: string) {
  const [counter] = await tx
    .insert(storeOrderCounterTable)
    .values({ storeId, last: FIRST_ORDER_NUMBER })
    .onConflictDoUpdate({
      target: storeOrderCounterTable.storeId,
      set: { last: sql`${storeOrderCounterTable.last} + 1` },
    })
    .returning({ number: storeOrderCounterTable.last });
  return (counter as { number: number }).number;
}
