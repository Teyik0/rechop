import {
  and,
  count,
  eq,
  gt,
  ilike,
  inArray,
  max,
  not,
  or,
  sql,
  sum,
} from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { SelectedFields } from "drizzle-orm/pg-core";
import { QueryBuilder } from "drizzle-orm/pg-core";

import {
  customerTable,
  orderTable,
  userTable,
} from "../../../../drizzle/schema";
import { perCurrency } from "../../orders/helpers/sales";
import type { currency, sales } from "../../price-lists/model";
import { likePattern } from "../../shared";
import type * as CustomerModel from "../model";

const paid = eq(orderTable.status, "PAID");

const paidOrders = <TSelection extends SelectedFields>(selection: TSelection) =>
  new QueryBuilder()
    .select(selection)
    .from(orderTable)
    .where(and(eq(orderTable.customerId, customerTable.id), paid));

export const listColumns = {
  id: customerTable.id,
  name: userTable.name,
  email: userTable.email,
  image: userTable.image,
  createdAt: customerTable.createdAt,
  ordersCount: sql`${paidOrders({ value: count() })}`.mapWith(Number),
  totalSpent: perCurrency<sales>(
    paidOrders({
      currency: orderTable.currency,
      amount: sql<number>`sum(${orderTable.totalAmount})`.as("amount"),
      orders: sql<number>`count(*)::int`.as("orders"),
    }).groupBy(orderTable.currency),
  ),
  lastOrderAt: sql<Date | null>`${paidOrders({
    value: max(orderTable.createdAt),
  })}`.mapWith(orderTable.createdAt),
};

export const paidStats = new QueryBuilder()
  .select({
    customerId: orderTable.customerId,
    ordersCount: count().as("ordersCount"),
    lastOrderAt: max(orderTable.createdAt).as("lastOrderAt"),
  })
  .from(orderTable)
  .where(paid)
  .groupBy(orderTable.customerId)
  .as("paidStats");

export const spentIn = (spent: currency) =>
  new QueryBuilder()
    .select({
      customerId: orderTable.customerId,
      amount: sum(orderTable.totalAmount).as("amount"),
    })
    .from(orderTable)
    .where(and(paid, eq(orderTable.currency, spent)))
    .groupBy(orderTable.customerId)
    .as("spent");

export const spentBy = (spent: currency) =>
  sql`coalesce((${new QueryBuilder()
    .select({ amount: sum(orderTable.totalAmount) })
    .from(orderTable)
    .where(
      and(
        eq(orderTable.customerId, customerTable.id),
        paid,
        eq(orderTable.currency, spent),
      ),
    )}), 0)`;

export const sortKeys = {
  createdAt: customerTable.createdAt,
  name: userTable.name,
  ordersCount: sql`coalesce(${paidStats.ordersCount}, 0)`,
  lastOrderAt: paidStats.lastOrderAt,
};

export const hasOrders = inArray(
  customerTable.id,
  new QueryBuilder()
    .select({ id: orderTable.customerId })
    .from(orderTable)
    .where(paid),
);

export const joinedRecently = gt(
  customerTable.createdAt,
  sql`now() - interval '30 days'`,
);

export const listConditions = ({
  search,
  orders,
  joined,
}: Partial<CustomerModel.getQuery>) => {
  const pattern = search && likePattern(search);
  return {
    search: pattern
      ? or(ilike(userTable.name, pattern), ilike(userTable.email, pattern))
      : undefined,
    orders: orders && (orders === "with" ? hasOrders : not(hasOrders)),
    joined: joined && joinedRecently,
  };
};

export const counted = (...where: (SQL | undefined)[]) =>
  sql<number>`(count(*) filter (where ${and(sql`true`, ...where)}))::int`;
