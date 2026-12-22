import type { Tx } from "@rechop/server/lib/db";
import type { SQL } from "drizzle-orm";
import { and, eq, gt, ilike, inArray, or, sql } from "drizzle-orm";
import { QueryBuilder } from "drizzle-orm/pg-core";

import type { orderItemTable } from "../../../../drizzle/schema";
import {
  customerTable,
  imageTable,
  orderDiscountTable,
  orderTable,
  productTranslationTable,
  userTable,
} from "../../../../drizzle/schema";
import { lastShippedTo } from "../../customers/helpers/sheet";
import { defaultLocale } from "../../locales/helpers/queries";
import { likePattern } from "../../shared";
import { COUNTRIES } from "../../stores/constants";
import { MAX_ORDER_NUMBER, ORDER_NUMBER, PERIODS } from "../constants";
import * as OrderModel from "../model";
import { contentsOf } from "./contents";
import type { Holder } from "./holds";
import { shippingAt, shownShipping, withParcels } from "./shipping";

export const now = sql`CURRENT_TIMESTAMP`;

export const zone = OrderModel.SHOP_TIME_ZONE;
export const shopToday = sql`(now() at time zone ${zone})::date`;
export const shopDay = (daysAgo: number) =>
  sql`(${shopToday} - ${daysAgo}::int)`;
export const sinceShopDay = (daysAgo: number) =>
  sql`${shopDay(daysAgo)}::timestamp at time zone ${zone}`;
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
    sql<string | null>`${new QueryBuilder()
      .select({ urlThumb: imageTable.urlThumb })
      .from(imageTable)
      .where(eq(imageTable.productId, item.productId))
      .orderBy(imageTable.position)
      .limit(1)}`,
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
  },
  extras: { shipping: shownShipping },
  with: {
    fulfillments: {
      columns: {
        orderId: false as const,
        locationId: false as const,
        organizationId: false as const,
      },
      with: {
        location: { columns: { id: true as const, name: true as const } },
      },
      orderBy: { shippedAt: "asc" as const, id: "asc" as const },
    },
    discounts: {
      columns: { orderId: false as const, organizationId: false as const },
      orderBy: { name: "asc" as const },
    },
    customer: {
      columns: { id: true as const },
      with: {
        user: { columns: { name: true as const, email: true as const } },
      },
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
  stripePaymentIntentId,
  stripeSessionId,
  ...order
}: OrderModel.orderResult): OrderModel.shopperOrder => ({
  ...order,
  fulfillments: fulfillments.map(({ location, ...parcel }) => parcel),
});

export async function lastAddress(tx: Tx, held: Holder) {
  const [order] = await lastShippedTo(tx, held);
  const address = order?.shippingAddress;
  const country = COUNTRIES.find((code) => code === address?.country);
  return address && country && { ...address, country };
}

type Where = NonNullable<
  NonNullable<Parameters<Tx["query"]["order"]["findMany"]>[0]>["where"]
>;

const readRows = (tx: Tx, where: Where) =>
  tx.query.order.findMany({ where, ...findOptions });

const toOrder = ({
  customer,
  fulfillments,
  items,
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
    customer: {
      id: customer.id,
      name: customer.user?.name ?? null,
      email: customer.user?.email ?? null,
    },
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
  period,
  inventoryId,
  discountId,
  locationId,
  q,
}: OrderModel.facetsQuery) => ({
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
        sql`${orderTable.customerId} = any(array(${new QueryBuilder()
          .select({ id: customerTable.id })
          .from(customerTable)
          .innerJoin(userTable, eq(userTable.id, customerTable.userId))
          .where(
            or(
              ilike(userTable.email, likePattern(q)),
              ilike(userTable.name, likePattern(q)),
            ),
          )}))`,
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
