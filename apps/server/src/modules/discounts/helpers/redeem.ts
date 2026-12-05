import type { db, Tx } from "@spice-world/server/lib/db";
import { and, eq, exists, inArray, ne, sql } from "drizzle-orm";

import {
  discountCodeTable,
  discountTable,
  orderTable,
  userTable,
} from "../../../../drizzle/schema";
import {
  DiscountAlreadyUsed,
  DiscountCodeNotFound,
  DiscountExhausted,
} from "../errors";
import { liveAt, usedBy } from "./queries";
import { eligibleVariants } from "./targets";

export async function readDiscount(
  tx: Tx | typeof db,
  {
    code,
    userId,
    variantIds,
  }: { code: string; userId: string; variantIds: string[] },
  lock = false,
) {
  const query = tx
    .select({
      discountId: discountTable.id,
      codeId: discountCodeTable.id,
      code: discountCodeTable.code,
      kind: discountTable.kind,
      value: discountTable.value,
      appliesTo: discountTable.appliesTo,
      minSubtotal: discountTable.minSubtotal,
      isLive: sql<boolean>`${liveAt(sql`clock_timestamp()`)}`,
      exhausted: sql<boolean>`${discountCodeTable.used} >= coalesce(${discountCodeTable.usageLimit}, ${discountCodeTable.used} + 1)`,
      usedByCustomer: sql<boolean>`${discountTable.oncePerCustomer} and ${exists(
        tx
          .select({ id: orderTable.id })
          .from(orderTable)
          .where(
            and(
              eq(orderTable.userId, userId),
              ne(orderTable.status, "CANCELLED"),
              usedBy(discountTable.id),
            ),
          ),
      )}`,
    })
    .from(discountCodeTable)
    .innerJoin(
      discountTable,
      eq(discountTable.id, discountCodeTable.discountId),
    );
  const named = eq(discountCodeTable.code, code);
  const rules = lock
    ? await tx
        .select({ id: discountTable.id })
        .from(discountTable)
        .where(
          inArray(
            discountTable.id,
            tx
              .select({ id: discountCodeTable.discountId })
              .from(discountCodeTable)
              .where(named),
          ),
        )
        .for("share")
    : [];
  if (lock) {
    await tx
      .select({ id: discountCodeTable.id })
      .from(discountCodeTable)
      .where(named)
      .for("update");
    await tx
      .select({ id: userTable.id })
      .from(userTable)
      .where(eq(userTable.id, userId))
      .for("no key update");
  }
  const [found] = await query.where(
    lock
      ? and(
          named,
          inArray(
            discountTable.id,
            rules.map(({ id }) => id),
          ),
        )
      : named,
  );
  if (!found?.isLive) {
    return new DiscountCodeNotFound();
  }
  if (found.exhausted) {
    return new DiscountExhausted();
  }
  if (found.usedByCustomer) {
    return new DiscountAlreadyUsed();
  }
  const { discountId, codeId, kind, value, minSubtotal } = found;
  const discount = { codeId, code, kind, value, minSubtotal };
  if (found.appliesTo === "ORDER") {
    return { ...discount, eligible: variantIds };
  }
  const reached = eligibleVariants(tx, discountId);
  const eligible = await tx
    .select({ id: reached.id })
    .from(reached)
    .where(inArray(reached.id, variantIds));
  return { ...discount, eligible: eligible.map(({ id }) => id) };
}
