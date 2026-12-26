import type { Tx } from "@rechop/server/lib/db";
import type { SQL } from "drizzle-orm";
import { and, eq, gt, ilike, inArray, or, sql } from "drizzle-orm";
import { QueryBuilder } from "drizzle-orm/pg-core";

import type { orderItemTable } from "../../../../drizzle/schema";
import {
  imageTable,
  orderDiscountTable,
  orderTable,
  productTranslationTable,
} from "../../../../drizzle/schema";
import { defaultLocale } from "../../locales/helpers/queries";
import { coverOf } from "../../products/helpers/covers";
import { likePattern } from "../../shared";
import { isWithdrawable } from "../../withdrawals/helpers/deadline";
import { shownWithdrawal, toRefund } from "../../withdrawals/helpers/queries";
import {
  MAX_ORDER_NUMBER,
  ORDER_NUMBER,
  PERIODS,
  SHIP_WITHIN_DAYS,
} from "../constants";
import * as OrderModel from "../model";
import { contentsOf } from "./contents";
import { shippingAt, shownShipping, withParcels } from "./shipping";
import { taxesOf } from "./taxes";
import { alertMissing, confirmationMissing, parcelMissing } from "./unsent";

export const now = sql`CURRENT_TIMESTAMP`;

export const zone = OrderModel.SHOP_TIME_ZONE;
export const shopToday = sql`(now() at time zone ${zone})::date`;
export const shopDay = (daysAgo: number) =>
  sql`(${shopToday} - ${daysAgo}::int)`;
export const sinceShopDay = (daysAgo: number) =>
  sql`${shopDay(daysAgo)}::timestamp at time zone ${zone}`;
export const dueAt = sql`coalesce(${orderTable.pickupAt}, ${orderTable.paidAt} + make_interval(days => ${SHIP_WITHIN_DAYS}::int), ${orderTable.createdAt})`;
export const sortKeys = {
  createdAt: orderTable.createdAt,
  due: dueAt,
  totalAmount: orderTable.totalAmount,
} satisfies Record<NonNullable<OrderModel.getQuery["sortBy"]>, unknown>;
export const paidStatus = eq(orderTable.status, "PAID");

const lineExtras = {
  productSlug: (item: typeof orderItemTable) =>
    sql<string | null>`${new QueryBuilder()
      .select({ slug: productTranslationTable.slug })
      .from(productTranslationTable)
      .where(
        and(
          eq(productTranslationTable.productId, item.productId),
          eq(productTranslationTable.locale, sql`${defaultLocale}`),
        ),
      )}`,
  productImage: (item: typeof orderItemTable) =>
    coverOf(item, imageTable.urlThumb),
};

const stockColumns = {
  columns: {
    fulfillmentId: true as const,
    inventoryId: true as const,
    quantity: true as const,
  },
};

const findOptions = {
  columns: {
    organizationId: false as const,
    paymentAccountId: false as const,
    stripeCouponId: false as const,
    confirmedEmailAt: false as const,
    sellerId: false as const,
    withdrawalUrl: false as const,
    guestId: false as const,
  },
  extras: { shipping: shownShipping, notEmailed: confirmationMissing },
  with: {
    paymentAccount: { columns: { stripeAccountId: true as const } },
    fulfillments: {
      columns: {
        orderId: false as const,
        locationId: false as const,
        organizationId: false as const,
        emailedAt: false as const,
        alertedAt: false as const,
      },
      extras: { notAlerted: alertMissing, notEmailed: parcelMissing },
      with: {
        location: { columns: { id: true as const, name: true as const } },
      },
      orderBy: { shippedAt: "asc" as const, id: "asc" as const },
    },
    withdrawals: {
      ...shownWithdrawal,
      orderBy: { receivedAt: "asc" as const, id: "asc" as const },
    },
    discounts: {
      columns: { orderId: false as const, organizationId: false as const },
      orderBy: { name: "asc" as const },
    },
    items: {
      where: { parentId: { isNull: true as const } },
      columns: {
        organizationId: false as const,
        parentId: false as const,
        allocatedAmount: false as const,
        configKey: false as const,
      },
      extras: lineExtras,
      orderBy: { id: "asc" as const },
      with: {
        stock: stockColumns,
        children: {
          columns: {
            organizationId: false as const,
            parentId: false as const,
            allocatedAmount: false as const,
            configKey: false as const,
            giftOf: false as const,
            perishable: false as const,
          },
          extras: {
            ...lineExtras,
            allocatedAmount: (item: typeof orderItemTable) =>
              sql<number>`${item.allocatedAmount}`,
          },
          orderBy: { id: "asc" as const },
          with: { stock: stockColumns },
        },
      },
    },
  },
};

export const forShopper = ({
  applicationFeeAmount,
  customer,
  disputed,
  fulfillments,
  lostAmount,
  notEmailed,
  stripeAccountId,
  stripePaymentIntentId,
  stripeSessionId,
  withdrawals: [withdrawal],
  ...order
}: OrderModel.orderResult): OrderModel.shopperOrder => ({
  ...order,
  withdrawnAt: withdrawal?.receivedAt ?? null,
  withdrawable: isWithdrawable({
    fulfillments,
    items: order.items,
    status: order.status,
  }),
  fulfillments: fulfillments.map(
    ({ location, notAlerted, notEmailed: unsent, ...parcel }) => parcel,
  ),
});

type Where = NonNullable<
  NonNullable<Parameters<Tx["query"]["order"]["findMany"]>[0]>["where"]
>;

const readRows = (tx: Tx, where: Where) =>
  tx.query.order.findMany({ where, ...findOptions });

function deliveryOf({
  pickup,
  relay,
  shippingAddress,
}: Pick<
  typeof orderTable.$inferSelect,
  "pickup" | "relay" | "shippingAddress"
>): OrderModel.orderResult["delivery"] {
  if (pickup) {
    return { method: "PICKUP", ...pickup };
  }
  return relay
    ? { method: "RELAY", ...relay }
    : { method: "HOME", address: shippingAddress };
}

const toOrder = ({
  buyerEmail,
  buyerName,
  customerId,
  delivery,
  fulfillments,
  items,
  paymentAccount,
  pickup,
  relay,
  shippingAddress,
  ...order
}: Awaited<ReturnType<typeof readRows>>[number]) => {
  const contents = contentsOf(
    items.flatMap(({ children, ...item }) => [
      { ...item, parentId: null },
      ...children.map((child) => ({ ...child, parentId: item.id })),
    ]),
  );
  return {
    ...order,
    stripeAccountId: paymentAccount.stripeAccountId,
    customer: { id: customerId, name: buyerName, email: buyerEmail },
    delivery: deliveryOf({ pickup, relay, shippingAddress }),
    taxes: taxesOf(
      items.flatMap(({ children, ...item }) => [item, ...children]),
      order.shippingAmount,
    ),
    fulfillments: fulfillments.map((parcel) => ({
      ...parcel,
      items: contents(parcel.id),
    })),
    items: items.map(({ children, stock, ...item }) => ({
      ...item,
      children: children.map(({ stock: drawn, ...child }) => child),
    })),
  };
};

export async function find(
  where: ({ id: string } | { stripePaymentIntentId: string }) & {
    stripeSessionId?: string;
  },
  tx: Tx,
) {
  const [order] = await readRows(tx, where);
  return order && toOrder(order);
}

export async function findMany(ids: string[], tx: Tx) {
  const orders = await readRows(tx, { id: { in: ids } });
  const byId = new Map(orders.map((order) => [order.id, toOrder(order)]));
  return ids.flatMap((id) => byId.get(id) ?? []);
}

export const shippingIn = (
  reached: SQL | undefined,
  orderStatus: OrderModel.OrderStatus[] | undefined,
) =>
  and(
    inArray(orderTable.status, orderStatus ? ["PENDING", "PAID"] : ["PAID"]),
    reached,
  );

export const listConditions = ({
  storeId,
  customerId,
  status: orderStatus,
  shipping,
  delivery,
  period,
  inventoryId,
  discountId,
  locationId,
  withdrawal,
  q,
}: OrderModel.facetsQuery) => ({
  withdrawal: withdrawal && toRefund,
  discountId: discountId
    ? inArray(
        orderTable.id,
        new QueryBuilder()
          .select({ id: orderDiscountTable.orderId })
          .from(orderDiscountTable)
          .where(eq(orderDiscountTable.discountId, discountId)),
      )
    : undefined,
  parcels:
    !shipping && (inventoryId || locationId)
      ? withParcels({ inventoryId, locationId })
      : undefined,
  delivery: delivery && inArray(orderTable.delivery, delivery),
  storeId: storeId ? eq(orderTable.storeId, storeId) : undefined,
  customerId: customerId ? eq(orderTable.customerId, customerId) : undefined,
  status: orderStatus && inArray(orderTable.status, orderStatus),
  shipping:
    shipping &&
    shippingIn(shippingAt({ inventoryId, locationId }, shipping), orderStatus),
  period:
    period &&
    gt(orderTable.createdAt, sql`now() - ${PERIODS[period]}::interval`),
  q: q
    ? or(
        ORDER_NUMBER.test(q) && Number(q) <= MAX_ORDER_NUMBER
          ? eq(orderTable.number, Number(q))
          : undefined,
        ilike(orderTable.buyerEmail, likePattern(q)),
        ilike(orderTable.buyerName, likePattern(q)),
      )
    : undefined,
});

export const listFilter = (query: Parameters<typeof listConditions>[0]) =>
  and(...Object.values(listConditions(query)));

export async function insertGiven(
  tx: Tx,
  orderId: string,
  promotions: (Omit<typeof orderDiscountTable.$inferInsert, "orderId"> & {
    status: string;
  })[],
) {
  const given = promotions.flatMap(
    ({ status, discountId, name, amount, shippingAmount }) =>
      status === "applied"
        ? [{ orderId, discountId, name, amount, shippingAmount }]
        : [],
  );
  if (given.length) {
    await tx.insert(orderDiscountTable).values(given);
  }
}
