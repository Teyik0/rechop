import { db } from "@spice-world/server/lib/db";
import { and, eq, ilike, inArray, not, or, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";

import {
  accountTable,
  orderTable,
  passkeyTable,
  sessionTable,
  userTable,
} from "../../../drizzle/schema";
import { likePattern } from "../shared";
import { UserNotFound } from "./errors";
import type * as UserModel from "./model";

const banned = sql<boolean>`(coalesce(${userTable.banned}, false) and (${userTable.banExpires} is null or ${userTable.banExpires} > now()))`;

const paidOrders = sql`from ${orderTable} where ${orderTable.userId} = ${userTable.id} and ${inArray(orderTable.status, ["PAID", "FULFILLED"])}`;

const listColumns = {
  id: userTable.id,
  name: userTable.name,
  email: userTable.email,
  emailVerified: userTable.emailVerified,
  image: userTable.image,
  role: userTable.role,
  banned,
  banReason: userTable.banReason,
  banExpires: userTable.banExpires,
  ordersCount: sql<number>`(select count(*)::int ${paidOrders})`,
  totalSpent: sql<number>`(select coalesce(sum(${orderTable.totalAmount}), 0)::int ${paidOrders})`,
  lastOrderAt:
    sql<Date | null>`(select max(${orderTable.createdAt}) ${paidOrders})`.mapWith(
      orderTable.createdAt,
    ),
  lastActiveAt:
    sql<Date | null>`(select max(${sessionTable.updatedAt}) from ${sessionTable} where ${sessionTable.userId} = ${userTable.id})`.mapWith(
      sessionTable.updatedAt,
    ),
  createdAt: userTable.createdAt,
};

const hasOrders = sql`exists (select 1 ${paidOrders})`;

const joinedRecently = sql`${userTable.createdAt} > now() - interval '30 days'`;

const listConditions = ({
  search,
  filter,
  orders,
  joined,
}: Partial<UserModel.getQuery>) => {
  const pattern = search && likePattern(search);
  return {
    search: pattern
      ? or(ilike(userTable.name, pattern), ilike(userTable.email, pattern))
      : undefined,
    filter:
      filter && (filter === "banned" ? banned : eq(userTable.role, filter)),
    orders: orders && (orders === "with" ? hasOrders : not(hasOrders)),
    joined: joined && joinedRecently,
  };
};

const counted = (...where: (SQL | undefined)[]) =>
  sql<number>`(count(*) filter (where ${and(sql`true`, ...where)}))::int`;

export const userService = {
  async get({
    skip,
    take,
    sortBy = "createdAt",
    sortDir = "desc",
    ...filters
  }: UserModel.getQuery) {
    const direction = sortDir === "asc" ? sql`asc` : sql`desc`;
    return await db
      .select(listColumns)
      .from(userTable)
      .where(and(...Object.values(listConditions(filters))))
      .orderBy(
        sql`${listColumns[sortBy]} ${direction} nulls last`,
        sql`${userTable.id} ${direction}`,
      )
      .offset(skip ?? 0)
      .limit(take ?? 25);
  },

  async facets({ search, ...filters }: UserModel.facetsQuery) {
    const { filter, orders, joined } = listConditions(filters);
    const role = (value: UserModel.role) => eq(userTable.role, value);
    const [counts] = await db
      .select({
        all: counted(),
        user: counted(role("user")),
        admin: counted(role("admin")),
        banned: counted(banned),
        withOrders: counted(hasOrders),
        joinedLast30Days: counted(joinedRecently),
        filter: {
          all: counted(orders, joined),
          user: counted(role("user"), orders, joined),
          admin: counted(role("admin"), orders, joined),
          banned: counted(banned, orders, joined),
        },
        orders: {
          with: counted(hasOrders, filter, joined),
          without: counted(not(hasOrders), filter, joined),
        },
        joined: counted(joinedRecently, filter, orders),
      })
      .from(userTable)
      .where(listConditions({ search }).search);
    return counts as NonNullable<typeof counts>;
  },

  async getById({ id }: { id: string }) {
    const [user] = await db
      .select({
        ...listColumns,
        stripeCustomerId: userTable.stripeCustomerId,
        providers: sql<
          string[]
        >`array(select ${accountTable.providerId} from ${accountTable} where ${accountTable.userId} = ${userTable.id} order by ${accountTable.providerId})`,
        lastLoginMethod: userTable.lastLoginMethod,
        twoFactorEnabled: userTable.twoFactorEnabled,
        passkeys: sql<number>`(select count(*)::int from ${passkeyTable} where ${passkeyTable.userId} = ${userTable.id})`,
        updatedAt: userTable.updatedAt,
      })
      .from(userTable)
      .where(eq(userTable.id, id));
    return user ?? new UserNotFound();
  },
};
