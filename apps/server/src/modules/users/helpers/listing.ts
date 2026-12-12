import { and, count, eq, inArray, max, sql, sum } from "drizzle-orm";
import type { SelectedFields } from "drizzle-orm/pg-core";
import { QueryBuilder } from "drizzle-orm/pg-core";

import {
  orderTable,
  sessionTable,
  userTable,
} from "../../../../drizzle/schema";
import { PAID_STATUSES } from "../../orders/constants";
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
  totalSpent: sql<number>`coalesce(${paidOrders({ value: sum(orderTable.totalAmount) })}, 0)::int`,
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
    totalSpent: sum(orderTable.totalAmount).as("totalSpent"),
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

export const sortKeys = {
  createdAt: userTable.createdAt,
  name: userTable.name,
  ordersCount: sql`coalesce(${paidStats.ordersCount}, 0)`,
  totalSpent: sql`coalesce(${paidStats.totalSpent}, 0)`,
  lastOrderAt: paidStats.lastOrderAt,
  lastActiveAt: activity.lastActiveAt,
};
