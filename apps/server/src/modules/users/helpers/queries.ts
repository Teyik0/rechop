import { currentTenant } from "@rechop/server/lib/db/tenant";
import { and, eq, gt, ilike, inArray, not, or, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { QueryBuilder } from "drizzle-orm/pg-core";

import {
  cartTable,
  memberTable,
  orderTable,
  userTable,
} from "../../../../drizzle/schema";
import { PAID_STATUSES } from "../../orders/constants";
import { likePattern } from "../../shared";
import type * as UserModel from "../model";

export const banned = sql<boolean>`(coalesce(${userTable.banned}, false) and (${userTable.banExpires} is null or ${userTable.banExpires} > now()))`;

export const hasOrders = inArray(
  userTable.id,
  new QueryBuilder()
    .select({ id: orderTable.userId })
    .from(orderTable)
    .where(inArray(orderTable.status, PAID_STATUSES)),
);

export const knownToMerchant = or(
  inArray(
    userTable.id,
    new QueryBuilder().select({ id: orderTable.userId }).from(orderTable),
  ),
  inArray(
    userTable.id,
    new QueryBuilder().select({ id: cartTable.userId }).from(cartTable),
  ),
  inArray(
    userTable.id,
    new QueryBuilder()
      .select({ id: memberTable.userId })
      .from(memberTable)
      .where(eq(memberTable.organizationId, currentTenant)),
  ),
);

export const joinedRecently = gt(
  userTable.createdAt,
  sql`now() - interval '30 days'`,
);

export const listConditions = ({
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

export const counted = (...where: (SQL | undefined)[]) =>
  sql<number>`(count(*) filter (where ${and(sql`true`, ...where)}))::int`;
