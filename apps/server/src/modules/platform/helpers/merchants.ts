import type { Tx } from "@rechop/server/lib/db";
import { platformMerchants } from "@rechop/server/lib/db";
import { and, asc, eq, gte, isNotNull, sql } from "drizzle-orm";

import {
  orderTable,
  storeDomainTable,
  storeSiteTable,
  storeTable,
} from "../../../../drizzle/schema";
import { isInvented } from "../../legal/helpers/seller";
import { paidStatus, sinceShopDay } from "../../orders/helpers/queries";
import { everPaid, keptAmount, perCurrency } from "../../orders/helpers/sales";
import { SALES_DAYS } from "../constants";
import type * as PlatformModel from "../model";

const recentDays = sinceShopDay(SALES_DAYS - 1);

const stateOf = (
  missing: PlatformModel.setupStep[],
  sales: PlatformModel.sales,
): PlatformModel.merchantState => {
  if (missing.length > 0) {
    return "SETTING_UP";
  }
  return sales.some(({ orders }) => orders > 0) ? "SELLING" : "READY";
};

export async function readMerchants(organizationId?: string) {
  const rows = await platformMerchants(recentDays, organizationId);
  return rows.map(({ stripeAccountId, ...row }) => {
    const done: Record<PlatformModel.setupStep, boolean> = {
      PRODUCT: row.products > 0,
      PRICE: row.priced,
      SHIPPING: row.ships,
      SELLER: row.siren !== null && !isInvented(row.siren) && row.hasTexts,
      PAYMENTS: row.paymentStatus === "ACTIVE",
      SITE: row.hasSite,
    };
    const missing = (Object.keys(done) as PlatformModel.setupStep[]).filter(
      (step) => !done[step],
    );
    const merchant: PlatformModel.merchant = {
      id: row.id,
      name: row.name,
      createdAt: row.createdAt,
      owner:
        row.ownerEmail === null
          ? null
          : { name: row.ownerName ?? "", email: row.ownerEmail },
      state: stateOf(missing, row.sales),
      missing,
      plan: row.plan,
      stores: row.stores,
      products: row.products,
      payment: row.paymentStatus && {
        status: row.paymentStatus,
        dueBy: row.paymentDueBy,
      },
      sales: row.sales,
      firstSaleAt: row.firstSaleAt,
      lastSaleAt: row.lastSaleAt,
      customerAccounts: row.customerAccounts,
    };
    return { merchant, stripeAccountId };
  });
}

export const merchantStores = (tx: Tx) =>
  tx
    .select({
      id: storeTable.id,
      name: storeTable.name,
      hosts: sql<string[]>`array(${tx
        .select({ host: storeDomainTable.host })
        .from(storeDomainTable)
        .where(eq(storeDomainTable.storeId, storeTable.id))
        .union(
          tx
            .select({ host: storeSiteTable.host })
            .from(storeSiteTable)
            .where(
              and(
                eq(storeSiteTable.storeId, storeTable.id),
                isNotNull(storeSiteTable.verifiedAt),
              ),
            ),
        )
        .orderBy(sql`1`)})`,
      sales: perCurrency<PlatformModel.sales>(
        tx
          .select({
            currency: orderTable.currency,
            amount: sql`sum(${keptAmount})`.as("amount"),
            orders: sql`count(*) filter (where ${paidStatus})`.as("orders"),
            fees: sql`sum(${orderTable.applicationFeeAmount})`.as("fees"),
          })
          .from(orderTable)
          .where(
            and(
              eq(orderTable.storeId, storeTable.id),
              everPaid,
              gte(orderTable.createdAt, recentDays),
            ),
          )
          .groupBy(orderTable.currency),
      ),
    })
    .from(storeTable)
    .orderBy(asc(storeTable.createdAt), asc(storeTable.id));
