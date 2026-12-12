import { and, count, eq, inArray, max, sql, sum } from "drizzle-orm";
import type { SelectedFields } from "drizzle-orm/pg-core";
import { QueryBuilder } from "drizzle-orm/pg-core";

import {
  orderTable,
  sessionTable,
  userTable,
} from "../../../../drizzle/schema";
import { PAID_STATUSES } from "../../orders/constants";
import { perCurrency } from "../../orders/helpers/sales";
import type { currency, sales } from "../../price-lists/model";
import { banned } from "./queries";

const paidOrders = <TSelection extends SelectedFields>(selection: TSelection) =>
  new QueryBuilder()
    .select(selection)
    .from(orderTable)
    .where(
      and(
        eq(orderTable.userId, userTable.id),
        inArray(orderTable.status, PAID_STATUSES),
      ),
    );

export const listColumns = {
  id: userTable.id,
  name: userTable.name,
  email: userTable.email,
  emailVerified: userTable.emailVerified,
  image: userTable.image,
  role: userTable.role,
  banned,
  banReason: userTable.banReason,
  banExpires: userTable.banExpires,
  ordersCount: sql`${paidOrders({ value: count() })}`.mapWith(Number),
  totalSpent: perCurrency<sales>(
    paidOrders({
      currency: orderTable.currency,
      amount: sql<number>`sum(${orderTable.totalAmount})::int`.as("amount"),
      orders: sql<number>`count(*)::int`.as("orders"),
    }).groupBy(orderTable.currency),
  ),
  lastOrderAt: sql<Date | null>`${paidOrders({
    value: max(orderTable.createdAt),
  })}`.mapWith(orderTable.createdAt),
  lastActiveAt: sql<Date | null>`${new QueryBuilder()
    .select({ value: max(sessionTable.updatedAt) })
    .from(sessionTable)
    .where(eq(sessionTable.userId, userTable.id))}`.mapWith(
    sessionTable.updatedAt,
  ),
  createdAt: userTable.createdAt,
};

export const paidStats = new QueryBuilder()
  .select({
    userId: orderTable.userId,
    ordersCount: count().as("ordersCount"),
    lastOrderAt: max(orderTable.createdAt).as("lastOrderAt"),
  })
  .from(orderTable)
  .where(inArray(orderTable.status, PAID_STATUSES))
  .groupBy(orderTable.userId)
  .as("paidStats");

export const activity = new QueryBuilder()
  .select({
    userId: sessionTable.userId,
    lastActiveAt: max(sessionTable.updatedAt).as("lastActiveAt"),
  })
  .from(sessionTable)
  .groupBy(sessionTable.userId)
  .as("activity");

export const spentIn = (spent: currency) =>
  new QueryBuilder()
    .select({
      userId: orderTable.userId,
      amount: sum(orderTable.totalAmount).as("amount"),
    })
    .from(orderTable)
    .where(
      and(
        inArray(orderTable.status, PAID_STATUSES),
        eq(orderTable.currency, spent),
      ),
    )
    .groupBy(orderTable.userId)
    .as("spent");

export const spentBy = (spent: currency) =>
  sql`coalesce((${new QueryBuilder()
    .select({ amount: sum(orderTable.totalAmount) })
    .from(orderTable)
    .where(
      and(
        eq(orderTable.userId, userTable.id),
        inArray(orderTable.status, PAID_STATUSES),
        eq(orderTable.currency, spent),
      ),
    )}), 0)`;

export const sortKeys = {
  createdAt: userTable.createdAt,
  name: userTable.name,
  ordersCount: sql`coalesce(${paidStats.ordersCount}, 0)`,
  lastOrderAt: paidStats.lastOrderAt,
  lastActiveAt: activity.lastActiveAt,
};
