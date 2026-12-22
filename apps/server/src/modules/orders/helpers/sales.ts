import type { SQLWrapper } from "drizzle-orm";
import { isNotNull, sql } from "drizzle-orm";

import { orderTable } from "../../../../drizzle/schema";
import type { amounts, currency, sales } from "../../price-lists/model";

export const everPaid = isNotNull(orderTable.paidAt);
export const keptAmount = sql`(${orderTable.totalAmount} - ${orderTable.refundedAmount} - ${orderTable.lostAmount})`;

export const perCurrency = <T extends amounts | sales>(grouped: SQLWrapper) =>
  sql<T>`coalesce((select json_agg(row_to_json(grouped) order by grouped.amount desc, grouped.currency) from (${grouped}) as grouped), '[]'::json)`;

export const largestFirst = <T extends { amount: number; currency: string }>(
  rows: T[],
) =>
  rows.toSorted(
    (a, b) => b.amount - a.amount || a.currency.localeCompare(b.currency),
  );

export const perCurrencyTotals = (
  rows: { currency: currency; discountGiven: number; revenue: number }[],
) => ({
  discountGiven: largestFirst(
    rows.map((row) => ({ currency: row.currency, amount: row.discountGiven })),
  ),
  revenue: largestFirst(
    rows.map((row) => ({ currency: row.currency, amount: row.revenue })),
  ),
});
