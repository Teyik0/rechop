import type { Tx } from "@rechop/server/lib/db";
import { and, eq, gt, ilike, inArray, or, sql } from "drizzle-orm";
import { QueryBuilder } from "drizzle-orm/pg-core";

import {
  imageTable,
  locationTable,
  orderDiscountTable,
  orderItemInventoryTable,
  orderItemTable,
  orderTable,
  productTranslationTable,
  userTable,
} from "../../../../drizzle/schema";
import { defaultLocale } from "../../locales/helpers/queries";
import { likePattern } from "../../shared";
import {
  MAX_ORDER_NUMBER,
  ORDER_NUMBER,
  PAID_STATUSES,
  PERIODS,
} from "../constants";
import * as OrderModel from "../model";

export const now = sql`CURRENT_TIMESTAMP`;

export const zone = OrderModel.SHOP_TIME_ZONE;
export const shopToday = sql`(now() at time zone ${zone})::date`;
export const shopDay = (daysAgo: number) =>
  sql`(${shopToday} - ${daysAgo}::int)`;
export const sinceShopDay = (daysAgo: number) =>
  sql`${shopDay(daysAgo)}::timestamp at time zone ${zone}`;
export const paidStatus = inArray(orderTable.status, PAID_STATUSES);

const lineExtras = {
  shipsFrom: (item: typeof orderItemTable) =>
    sql<OrderModel.shipsFrom>`coalesce((${new QueryBuilder()
      .select({
        places: sql`jsonb_agg(jsonb_build_object('locationId', ${locationTable.id}, 'name', ${locationTable.name}, 'inventoryId', ${orderItemInventoryTable.inventoryId}, 'quantity', ${orderItemInventoryTable.quantity}) order by ${locationTable.name}, ${orderItemInventoryTable.id})`,
      })
      .from(orderItemInventoryTable)
      .innerJoin(
        locationTable,
        eq(locationTable.id, orderItemInventoryTable.locationId),
      )
      .where(eq(orderItemInventoryTable.orderItemId, item.id))}), '[]'::jsonb)`,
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

export const findOptions = {
  columns: { organizationId: false as const, stripeCouponId: false as const },
  with: {
    discounts: {
      columns: { orderId: false as const, organizationId: false as const },
      orderBy: { name: "asc" as const },
    },
    user: {
      columns: {
        id: true as const,
        name: true as const,
        email: true as const,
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
        },
      },
    },
  },
};

interface Shipped {
  shipsFrom: OrderModel.shipsFrom;
}

export const forShopper = <
  Order extends { items: (Shipped & { children: Shipped[] })[] },
>(
  order: Order,
): Order => ({
  ...order,
  items: order.items.map((item) => ({
    ...item,
    shipsFrom: [],
    children: item.children.map((child) => ({ ...child, shipsFrom: [] })),
  })),
});

export interface OrderScope {
  organizationId: string;
  storeId?: string;
  userId?: string;
}

export async function find(
  where: { id: string; stripeSessionId?: string } & Omit<
    Partial<OrderScope>,
    "organizationId"
  >,
  tx: Tx,
) {
  return await tx.query.order.findFirst({
    where,
    ...findOptions,
  });
}

export const shippable = (order = orderTable) =>
  inArray(order.status, PAID_STATUSES);

export const listConditions = (
  {
    storeId,
    userId,
    status: orderStatus,
    shipping,
    period,
    inventoryId,
    discountId,
    q,
  }: OrderModel.facetsQuery & Omit<Partial<OrderScope>, "organizationId">,
  order = orderTable,
) => ({
  inventoryId: inventoryId
    ? inArray(
        order.id,
        new QueryBuilder()
          .select({ id: orderItemTable.orderId })
          .from(orderItemInventoryTable)
          .innerJoin(
            orderItemTable,
            eq(orderItemTable.id, orderItemInventoryTable.orderItemId),
          )
          .where(eq(orderItemInventoryTable.inventoryId, inventoryId)),
      )
    : undefined,
  discountId: discountId
    ? inArray(
        order.id,
        new QueryBuilder()
          .select({ id: orderDiscountTable.orderId })
          .from(orderDiscountTable)
          .where(eq(orderDiscountTable.discountId, discountId)),
      )
    : undefined,
  storeId: storeId ? eq(order.storeId, storeId) : undefined,
  userId: userId ? eq(order.userId, userId) : undefined,
  status: orderStatus && inArray(order.status, orderStatus),
  shipping:
    shipping && and(shippable(order), inArray(order.shippingStatus, shipping)),
  period:
    period && gt(order.createdAt, sql`now() - ${PERIODS[period]}::interval`),
  q: q
    ? or(
        ORDER_NUMBER.test(q) && Number(q) <= MAX_ORDER_NUMBER
          ? eq(order.number, Number(q))
          : undefined,
        sql`${order.userId} = any(array(${new QueryBuilder()
          .select({ id: userTable.id })
          .from(userTable)
          .where(
            or(
              ilike(userTable.email, likePattern(q)),
              ilike(userTable.name, likePattern(q)),
            ),
          )}))`,
      )
    : undefined,
});

export const listFilter = (
  query: Parameters<typeof listConditions>[0],
  order = orderTable,
) => and(...Object.values(listConditions(query, order)));
