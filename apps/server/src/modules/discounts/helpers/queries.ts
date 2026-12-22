import type { Tx } from "@rechop/server/lib/db";
import type { AnyColumn, SQL } from "drizzle-orm";
import {
  and,
  count,
  countDistinct,
  desc,
  eq,
  exists,
  gt,
  ilike,
  inArray,
  isNull,
  lt,
  lte,
  ne,
  notExists,
  or,
  sql,
} from "drizzle-orm";
import { QueryBuilder } from "drizzle-orm/pg-core";

import {
  discountAmountTable,
  discountCodeTable,
  discountStoreTable,
  discountTable,
  discountTargetTable,
  discountTranslationTable,
  orderDiscountTable,
  orderTable,
} from "../../../../drizzle/schema";
import type { Texts } from "../../locales/helpers/translations";
import { keptAmount, perCurrencyTotals } from "../../orders/helpers/sales";
import type { uuidGuard } from "../../shared";
import { likePattern } from "../../shared";
import type * as DiscountModel from "../model";
import { CODES_SHOWN, REACH_CAP } from "../model";
import { eligibleVariants, labeledTargets } from "./targets";

const clock = sql`CURRENT_TIMESTAMP(3)`;
export const liveAt = (at: SQL) =>
  and(
    eq(discountTable.active, true),
    lte(discountTable.startsAt, at),
    or(isNull(discountTable.endsAt), gt(discountTable.endsAt, at)),
  );
const redeemable = exists(
  new QueryBuilder()
    .select({ id: discountCodeTable.id })
    .from(discountCodeTable)
    .where(
      and(
        eq(discountCodeTable.discountId, discountTable.id),
        or(
          isNull(discountCodeTable.usageLimit),
          lt(discountCodeTable.used, discountCodeTable.usageLimit),
        ),
      ),
    ),
);
const lacks = (role: "BUY" | "GET") =>
  notExists(
    new QueryBuilder()
      .select({ id: discountTargetTable.id })
      .from(discountTargetTable)
      .where(
        and(
          eq(discountTargetTable.discountId, discountTable.id),
          eq(discountTargetTable.role, role),
        ),
      ),
  );
export const untargeted = or(
  and(eq(discountTable.appliesTo, "ITEMS"), lacks("BUY")),
  and(eq(discountTable.kind, "BUY_GET"), lacks("GET")),
) as SQL;
export const state = sql<DiscountModel.discountState>`case
  when not ${discountTable.active} then 'disabled'
  when ${untargeted} then 'ended'
  when ${discountTable.startsAt} > ${clock} then 'scheduled'
  when ${discountTable.endsAt} <= ${clock} then 'ended'
  when not (${discountTable.automatic} or ${redeemable}) then 'used_up'
  else 'live' end`;

const names = sql<Texts>`(${new QueryBuilder()
  .select({
    names: sql`jsonb_object_agg(${discountTranslationTable.locale}, ${discountTranslationTable.name})`,
  })
  .from(discountTranslationTable)
  .where(eq(discountTranslationTable.discountId, discountTable.id))})`;

const amounts = sql<
  DiscountModel.discountRow["amounts"]
>`coalesce((${new QueryBuilder()
  .select({
    amounts: sql`jsonb_agg(jsonb_build_object('currency', ${discountAmountTable.currency}, 'value', ${discountAmountTable.value}, 'minSubtotal', ${discountAmountTable.minSubtotal}) order by ${discountAmountTable.currency})`,
  })
  .from(discountAmountTable)
  .where(eq(discountAmountTable.discountId, discountTable.id))}), '[]')`;

const storeIds = sql<string[] | null>`(${new QueryBuilder()
  .select({
    storeIds: sql`jsonb_agg(${discountStoreTable.storeId} order by ${discountStoreTable.storeId})`,
  })
  .from(discountStoreTable)
  .where(eq(discountStoreTable.discountId, discountTable.id))})`;

export const discountColumns = {
  id: discountTable.id,
  name: names,
  kind: discountTable.kind,
  percent: discountTable.percent,
  amounts,
  storeIds,
  appliesTo: discountTable.appliesTo,
  automatic: discountTable.automatic,
  combinable: discountTable.combinable,
  minQuantity: discountTable.minQuantity,
  getQuantity: discountTable.getQuantity,
  gift: discountTable.gift,
  oncePerCustomer: discountTable.oncePerCustomer,
  active: discountTable.active,
  startsAt: discountTable.startsAt,
  endsAt: discountTable.endsAt,
  state,
};

export const searched = (q?: string) =>
  q
    ? or(
        exists(
          new QueryBuilder()
            .select({ id: discountTranslationTable.discountId })
            .from(discountTranslationTable)
            .where(
              and(
                eq(discountTranslationTable.discountId, discountTable.id),
                ilike(discountTranslationTable.name, likePattern(q)),
              ),
            ),
        ),
        exists(
          new QueryBuilder()
            .select({ id: discountCodeTable.id })
            .from(discountCodeTable)
            .where(
              and(
                eq(discountCodeTable.discountId, discountTable.id),
                ilike(discountCodeTable.code, likePattern(q)),
              ),
            ),
        ),
      )
    : undefined;

export const usedBy = (discountId: SQL | AnyColumn) =>
  inArray(
    orderTable.id,
    new QueryBuilder()
      .select({ id: orderDiscountTable.orderId })
      .from(orderDiscountTable)
      .where(eq(orderDiscountTable.discountId, discountId)),
  );

const codeColumns = {
  id: discountCodeTable.id,
  code: discountCodeTable.code,
  usageLimit: discountCodeTable.usageLimit,
  used: discountCodeTable.used,
};

export const codesOf = (
  tx: Tx,
  { id, after, take }: DiscountModel.codesQuery & uuidGuard,
) =>
  tx
    .select(codeColumns)
    .from(discountCodeTable)
    .where(
      and(
        eq(discountCodeTable.discountId, id),
        after ? lt(discountCodeTable.id, after) : undefined,
      ),
    )
    .orderBy(desc(discountCodeTable.id))
    .limit(take ?? CODES_SHOWN);

export async function find(id: string, tx: Tx) {
  const [discount] = await tx
    .select({
      ...discountColumns,
      version: discountTable.version,
      createdAt: discountTable.createdAt,
      updatedAt: discountTable.updatedAt,
    })
    .from(discountTable)
    .where(eq(discountTable.id, id));
  if (!discount) {
    return;
  }
  const reached = tx
    .select()
    .from(eligibleVariants(tx, id))
    .limit(REACH_CAP + 1)
    .as("reached");
  const paid = eq(orderTable.status, "PAID");
  const [targets, codes, codeCount, [reach], [stats], byCurrency] =
    await Promise.all([
      labeledTargets(tx, [id]),
      codesOf(tx, { id }),
      tx.$count(discountCodeTable, eq(discountCodeTable.discountId, id)),
      discount.appliesTo === "ITEMS"
        ? tx
            .select({
              products: sql<
                number | null
              >`(case when ${count()} > ${REACH_CAP} then null else ${countDistinct(reached.productId)} end)::int`,
              variants: count(),
            })
            .from(reached)
        : [{ products: 0, variants: 0 }],
      tx
        .select({
          orders: sql<number>`(count(*) filter (where ${ne(orderTable.status, "CANCELLED")}))::int`,
          pending: sql<number>`(count(*) filter (where ${eq(orderTable.status, "PENDING")}))::int`,
        })
        .from(orderDiscountTable)
        .innerJoin(orderTable, eq(orderTable.id, orderDiscountTable.orderId))
        .where(eq(orderDiscountTable.discountId, id)),
      tx
        .select({
          currency: orderTable.currency,
          discountGiven:
            sql<number>`sum(${orderDiscountTable.amount} + ${orderDiscountTable.shippingAmount})`.mapWith(
              Number,
            ),
          revenue: sql<number>`sum(${keptAmount})`.mapWith(Number),
        })
        .from(orderDiscountTable)
        .innerJoin(orderTable, eq(orderTable.id, orderDiscountTable.orderId))
        .where(and(eq(orderDiscountTable.discountId, id), paid))
        .groupBy(orderTable.currency),
    ]);
  return {
    ...discount,
    targets: targets.map(({ discountId, ...target }) => target),
    codes,
    codeCount,
    reach: reach ?? { products: 0, variants: 0 },
    stats: {
      orders: stats?.orders ?? 0,
      pending: stats?.pending ?? 0,
      ...perCurrencyTotals(byCurrency),
    },
  } as DiscountModel.discountResult;
}
