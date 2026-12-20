import type { Tx } from "@rechop/server/lib/db";
import { eq, sql } from "drizzle-orm";

import { discountCodeTable } from "../../../../drizzle/schema";
import type { Promotion } from "../../discounts/helpers/engine";

export async function moveUses(
  tx: Tx,
  codeId: string | null | undefined,
  delta: 1 | -1,
) {
  if (!codeId) {
    return;
  }
  await tx
    .update(discountCodeTable)
    .set({ used: sql`${discountCodeTable.used} + ${delta}::int` })
    .where(eq(discountCodeTable.id, codeId));
}

const COUPON_NAME_LENGTH = 40;

export const couponName = (promotions: Promotion[]) =>
  promotions
    .filter(
      ({ kind, status }) => kind !== "FREE_SHIPPING" && status === "applied",
    )
    .map(({ code, name }) => code ?? name)
    .join(" + ")
    .slice(0, COUPON_NAME_LENGTH);
