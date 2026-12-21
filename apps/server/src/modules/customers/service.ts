import { SNAPSHOT, withTenant } from "@rechop/server/lib/db";
import { and, asc, desc, eq, inArray, not, sql } from "drizzle-orm";
import type { SQLWrapper } from "drizzle-orm";
import { QueryBuilder } from "drizzle-orm/pg-core";

import { customerTable, userTable } from "../../../drizzle/schema";
import { CustomerNotFound, SpentSortWithoutCurrency } from "./errors";
import {
  counted,
  hasOrders,
  joinedRecently,
  listColumns,
  listConditions,
  paidStats,
  sortKeys,
  spentBy,
  spentIn,
} from "./helpers/listing";
import type * as CustomerModel from "./model";

export const customerService = {
  async get({
    organizationId,
    skip = 0,
    take = 25,
    sortBy = "createdAt",
    sortDir = "desc",
    currency,
    ...filters
  }: CustomerModel.getQuery & { organizationId: string }) {
    const direction = sortDir === "asc" ? asc : desc;
    const order = (key: SQLWrapper) => [
      sortBy === "createdAt"
        ? direction(key)
        : sql`${direction(key)} nulls last`,
      direction(customerTable.id),
    ];
    if (sortBy === "totalSpent" && !currency) {
      return new SpentSortWithoutCurrency();
    }
    const spent = currency && spentIn(currency);
    const page = new QueryBuilder()
      .select({ id: customerTable.id })
      .from(customerTable)
      .leftJoin(userTable, eq(userTable.id, customerTable.userId));
    const ranked =
      sortBy === "totalSpent" && spent
        ? page
            .leftJoin(spent, eq(spent.customerId, customerTable.id))
            .where(and(...Object.values(listConditions(filters))))
            .orderBy(...order(sql`coalesce(${spent.amount}, 0)`))
        : page
            .leftJoin(paidStats, eq(paidStats.customerId, customerTable.id))
            .where(and(...Object.values(listConditions(filters))))
            .orderBy(...order(sortKeys[sortBy as keyof typeof sortKeys]));
    return await withTenant(
      organizationId,
      async (tx) =>
        await tx
          .select(listColumns)
          .from(customerTable)
          .leftJoin(userTable, eq(userTable.id, customerTable.userId))
          .where(inArray(customerTable.id, ranked.offset(skip).limit(take)))
          .orderBy(
            ...order(
              sortBy === "totalSpent" && currency
                ? spentBy(currency)
                : listColumns[sortBy as keyof typeof sortKeys],
            ),
          ),
      SNAPSHOT,
    );
  },

  async facets({
    organizationId,
    search,
    ...filters
  }: CustomerModel.facetsQuery & { organizationId: string }) {
    const { orders, joined } = listConditions(filters);
    const [counts] = await withTenant(
      organizationId,
      async (tx) =>
        await tx
          .select({
            all: counted(),
            orders: {
              with: counted(hasOrders, joined),
              without: counted(not(hasOrders), joined),
            },
            joined: counted(joinedRecently, orders),
          })
          .from(customerTable)
          .leftJoin(userTable, eq(userTable.id, customerTable.userId))
          .where(listConditions({ search }).search),
      SNAPSHOT,
    );
    return counts as NonNullable<typeof counts>;
  },

  async getById({
    id,
    organizationId,
  }: {
    id: string;
    organizationId: string;
  }) {
    const [customer] = await withTenant(
      organizationId,
      async (tx) =>
        await tx
          .select(listColumns)
          .from(customerTable)
          .leftJoin(userTable, eq(userTable.id, customerTable.userId))
          .where(eq(customerTable.id, id)),
      SNAPSHOT,
    );
    return customer ?? new CustomerNotFound();
  },
};
