import { SNAPSHOT, withTenant } from "@rechop/server/lib/db";
import { and, asc, desc, eq, inArray, not, sql } from "drizzle-orm";
import type { SQLWrapper } from "drizzle-orm";
import { QueryBuilder } from "drizzle-orm/pg-core";
import { log } from "evlog";

import { customerTable, userTable } from "../../../drizzle/schema";
import { tell } from "../customer-accounts/helpers/emails";
import type { Owner } from "../payments/helpers/account";
import {
  CustomerAlreadyForgotten,
  CustomerEmailMismatch,
  CustomerHasOwnAccount,
  CustomerNotFound,
  CustomerOrderAwaitingPayment,
  CustomerOwnerRequired,
  SpentSortWithoutCurrency,
} from "./errors";
import { awaitingPayment, heldForForget, noticeOf } from "./helpers/forget";
import {
  counted,
  hasOrders,
  joinedRecently,
  listColumns,
  listConditions,
  paidStats,
  shown,
  sortKeys,
  spentBy,
  spentIn,
} from "./helpers/listing";
import { forgetCustomer } from "./helpers/sheet";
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
    const rows = await withTenant(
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
    return rows.map(shown);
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
    return customer ? shown(customer) : new CustomerNotFound();
  },

  async forget({
    email: typed,
    id,
    organizationId,
    role,
    userId,
  }: CustomerModel.forgetBody & Owner & { id: string; userId: string }) {
    if (role !== "owner") {
      return new CustomerOwnerRequired();
    }
    const forgotten = await withTenant(organizationId, async (tx) => {
      const sheet = await heldForForget(tx, id);
      if (!sheet) {
        return new CustomerNotFound();
      }
      if (sheet.ownAccount) {
        return new CustomerHasOwnAccount();
      }
      const { email } = sheet;
      if (email === null) {
        return new CustomerAlreadyForgotten();
      }
      if (typed.trim().toLowerCase() !== email.toLowerCase()) {
        return new CustomerEmailMismatch();
      }
      const awaiting = await awaitingPayment(tx, id, email);
      if (awaiting.length > 0) {
        return new CustomerOrderAwaitingPayment(awaiting);
      }
      const notice = await noticeOf(tx, id);
      await forgetCustomer(tx, id);
      log.info({ action: "customer_deleted", customerId: id, by: userId });
      return { email, notice };
    });
    if (forgotten instanceof Error) {
      return forgotten;
    }
    const { email, notice } = forgotten;
    const notified = await tell(email, notice?.from, {
      event: "forgotten",
      key: `customer-forgotten/${id}`,
      locale: notice?.locale ?? "en",
    });
    return { id, notified };
  },
};
