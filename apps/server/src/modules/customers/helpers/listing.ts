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
} from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { SelectedFields } from "drizzle-orm/pg-core";
import { QueryBuilder } from "drizzle-orm/pg-core";

import {
  customerTable,
  orderTable,
  userTable,
} from "../../../../drizzle/schema";
import {
  hasGoogle,
  hasPassword,
} from "../../customer-accounts/helpers/sessions";
import { everPaid, keptAmount, perCurrency } from "../../orders/helpers/sales";
import type { currency, sales } from "../../price-lists/model";
import { likePattern } from "../../shared";
import type * as CustomerModel from "../model";

const paid = eq(orderTable.status, "PAID");

const spentAmount = sql<number>`sum(${keptAmount})`;
const paidCount = sql<number>`(count(*) filter (where ${paid}))::int`;

const paidOrders = <TSelection extends SelectedFields>(selection: TSelection) =>
  new QueryBuilder()
    .select(selection)
    .from(orderTable)
    .where(and(eq(orderTable.customerId, customerTable.id), paid));

const shownName = sql<
  string | null
>`coalesce(${userTable.name}, ${customerTable.name})`;

export const listColumns = {
  id: customerTable.id,
  name: shownName,
  email: sql<
    string | null
  >`coalesce(${userTable.email}, ${customerTable.email})`,
  image: userTable.image,
  createdAt: customerTable.createdAt,
  ordersCount: sql`${paidOrders({ value: count() })}`.mapWith(Number),
  totalSpent: perCurrency<sales>(
    new QueryBuilder()
      .select({
        currency: orderTable.currency,
        amount: spentAmount.as("amount"),
        orders: paidCount.as("orders"),
      })
      .from(orderTable)
      .where(and(eq(orderTable.customerId, customerTable.id), everPaid))
      .groupBy(orderTable.currency)
      .having(or(gt(paidCount, 0), gt(spentAmount, 0))),
  ),
  lastOrderAt: sql<Date | null>`${paidOrders({
    value: max(orderTable.createdAt),
  })}`.mapWith(orderTable.createdAt),
  verifiedAt: customerTable.emailVerifiedAt,
  password: hasPassword,
  google: hasGoogle,
  ownAccount: sql<boolean>`${customerTable.userId} is not null`,
};

interface Listed {
  email: string | null;
  google: boolean;
  ownAccount: boolean;
  password: boolean;
  verifiedAt: Date | null;
}

export const shown = <TRow extends Listed>({
  verifiedAt,
  password,
  google,
  ownAccount,
  ...row
}: TRow) => ({
  ...row,
  account: verifiedAt && { since: verifiedAt, password, google },
  forgettable: row.email !== null && !ownAccount,
});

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
      amount: spentAmount.as("amount"),
    })
    .from(orderTable)
    .where(and(everPaid, eq(orderTable.currency, spent)))
    .groupBy(orderTable.customerId)
    .as("spent");

export const spentBy = (spent: currency) =>
  sql`coalesce((${new QueryBuilder()
    .select({ amount: spentAmount })
    .from(orderTable)
    .where(
      and(
        eq(orderTable.customerId, customerTable.id),
        everPaid,
        eq(orderTable.currency, spent),
      ),
    )}), 0)`;

export const sortKeys = {
  createdAt: customerTable.createdAt,
  name: shownName,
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

const named = (pattern: string) =>
  new QueryBuilder()
    .select({ id: customerTable.id })
    .from(customerTable)
    .innerJoin(userTable, eq(userTable.id, customerTable.userId))
    .where(or(ilike(userTable.name, pattern), ilike(userTable.email, pattern)))
    .unionAll(
      new QueryBuilder()
        .select({ id: customerTable.id })
        .from(customerTable)
        .where(
          or(
            ilike(customerTable.email, pattern),
            ilike(customerTable.name, pattern),
          ),
        ),
    );

export const listConditions = ({
  search,
  orders,
  joined,
}: Partial<CustomerModel.getQuery>) => {
  const pattern = search && likePattern(search);
  return {
    search: pattern ? inArray(customerTable.id, named(pattern)) : undefined,
    orders: orders && (orders === "with" ? hasOrders : not(hasOrders)),
    joined: joined && joinedRecently,
  };
};

export const counted = (...where: (SQL | undefined)[]) =>
  sql<number>`(count(*) filter (where ${and(sql`true`, ...where)}))::int`;
