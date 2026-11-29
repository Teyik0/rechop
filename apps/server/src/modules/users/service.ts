import { db } from "@spice-world/server/lib/db";
import { and, desc, eq, ilike, inArray, or, sql } from "drizzle-orm";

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

const listFilters = ({ search, filter }: Partial<UserModel.getQuery>) => {
  const pattern = search && likePattern(search);
  return and(
    pattern
      ? or(ilike(userTable.name, pattern), ilike(userTable.email, pattern))
      : undefined,
    filter === "banned" ? banned : undefined,
    filter === "user" || filter === "admin"
      ? eq(userTable.role, filter)
      : undefined,
  );
};

export const userService = {
  async get({ skip, take, ...filters }: UserModel.getQuery) {
    return await db
      .select(listColumns)
      .from(userTable)
      .where(listFilters(filters))
      .orderBy(desc(userTable.createdAt), desc(userTable.id))
      .offset(skip ?? 0)
      .limit(take ?? 25);
  },

  async facets(query: UserModel.facetsQuery) {
    const [counts] = await db
      .select({
        all: sql<number>`count(*)::int`,
        user: sql<number>`(count(*) filter (where ${eq(userTable.role, "user")}))::int`,
        admin: sql<number>`(count(*) filter (where ${eq(userTable.role, "admin")}))::int`,
        banned: sql<number>`(count(*) filter (where ${banned}))::int`,
        withOrders: sql<number>`(count(*) filter (where exists (select 1 ${paidOrders})))::int`,
        joinedLast30Days: sql<number>`(count(*) filter (where ${userTable.createdAt} > now() - interval '30 days'))::int`,
      })
      .from(userTable)
      .where(listFilters(query));
    return (
      counts ?? {
        all: 0,
        user: 0,
        admin: 0,
        banned: 0,
        withOrders: 0,
        joinedLast30Days: 0,
      }
    );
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
