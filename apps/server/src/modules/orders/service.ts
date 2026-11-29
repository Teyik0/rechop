import { purge, purgeOnSuccess, tag } from "@spice-world/server/lib/cdn";
import { db } from "@spice-world/server/lib/db";
import { env } from "@spice-world/server/lib/env";
import {
  and,
  asc,
  EmptyFilter,
  eq,
  gte,
  ilike,
  inArray,
  lt,
  or,
  sql,
} from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { status } from "elysia";
import { log } from "evlog";
import { Resend } from "resend";

import {
  attributeValueTable,
  attributeValueToProductVariantTable,
  imageTable,
  inventoryTable,
  orderItemTable,
  orderTable,
  productTable,
  productVariantTable,
  userTable,
} from "../../../drizzle/schema";
import { InsufficientStock } from "../products/errors";
import { refreshListing } from "../products/service";
import type { uuidGuard } from "../shared";
import { likePattern } from "../shared";
import {
  InvalidShippingTransition,
  InvalidStatusTransition,
  NoPaymentToRefund,
  OrderAlreadyPaid,
  OrderNotFound,
  OrderRequiresRefund,
  OrderStatusChanged,
  PriceChanged,
  RefundFailed,
  RefundPending,
  StripeUnavailable,
  VariantNotAvailable,
} from "./errors";
import * as OrderModel from "./model";
import {
  closeStripeCheckout,
  createStripeCheckout,
  refundStripePayment,
} from "./stripe";

const resend = env.RESEND_API_KEY ? new Resend(env.RESEND_API_KEY) : null;

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

const now = sql`CURRENT_TIMESTAMP`;

const zone = OrderModel.SHOP_TIME_ZONE;
const shopToday = sql`(now() at time zone ${zone})::date`;
const shopDay = (daysAgo: number) => sql`(${shopToday} - ${daysAgo}::int)`;
const sinceShopDay = (daysAgo: number) =>
  sql`${shopDay(daysAgo)}::timestamp at time zone ${zone}`;
const paidStatus = inArray(orderTable.status, ["PAID", "FULFILLED"]);

async function find(
  where: { id: string; stripeSessionId?: string; userId?: string },
  tx: Tx | typeof db = db,
) {
  return await tx.query.order.findFirst({
    where,
    ...orderService.findOptions,
  });
}

export const orderService = {
  findOptions: {
    with: {
      user: {
        columns: {
          id: true as const,
          name: true as const,
          email: true as const,
        },
      },
      items: {
        columns: { inventoryId: false as const, stockUsage: false as const },
        extras: {
          productImage: (item: typeof orderItemTable) =>
            sql<
              string | null
            >`(select ${imageTable.urlThumb} from ${imageTable} where ${imageTable.productId} = ${item.productId} order by ${imageTable.position} limit 1)`,
        },
        orderBy: { id: "asc" as const },
      },
    },
  },

  async createCheckout({
    userId,
    items,
    shippingAddress,
  }: OrderModel.checkoutBody & { userId: string }) {
    const variantIds = items.map(({ variantId }) => variantId);
    const quote = priceCart(items, await readCart(db, variantIds));
    if (quote instanceof Error) {
      return quote;
    }
    const orderId = Bun.randomUUIDv7();
    const checkout = await createStripeCheckout({
      items: stripeItems(quote),
      metadata: { orderId },
    });
    if (!checkout) {
      return new StripeUnavailable();
    }

    let restocked: string[] = [];
    const result = await db.transaction(async (tx) => {
      const locked = await tx
        .select({ id: inventoryTable.id })
        .from(inventoryTable)
        .innerJoin(
          productVariantTable,
          eq(productVariantTable.inventoryId, inventoryTable.id),
        )
        .where(inArray(productVariantTable.id, variantIds))
        .orderBy(asc(inventoryTable.id))
        .for("update", { of: inventoryTable });
      const cart = priceCart(
        items,
        await readCart(tx, variantIds),
        new Set(locked.map(({ id }) => id)),
      );
      // Nothing written yet: safe to return.
      if (cart instanceof Error) {
        return cart;
      }
      if (
        cart.lines.some(
          (line, i) => line.unitPrice !== quote.lines[i]?.unitPrice,
        )
      ) {
        return new PriceChanged();
      }
      await tx.insert(orderTable).values({
        id: orderId,
        userId,
        stripeSessionId: checkout.id,
        subtotalAmount: cart.subtotalAmount,
        shippingAmount: cart.shippingAmount,
        totalAmount: cart.subtotalAmount + cart.shippingAmount,
        shippingAddress,
      });
      await tx.insert(orderItemTable).values(
        cart.lines.map((line) => ({
          ...line,
          id: Bun.randomUUIDv7(),
          orderId,
        })),
      );
      restocked = await moveStock(tx, orderId, -1);
      return status("Created", {
        order: (await find({ id: orderId }, tx)) as OrderModel.orderResult,
        checkoutUrl: checkout.url,
      });
    });
    if (result instanceof Error) {
      await expireUnused(checkout.id);
    }
    // stock shows in the listings (total, prices in stock) and on the product pages
    return purgeOnSuccess(result, {
      stale: [tag.products, ...restocked.map(tag.product)],
    });
  },

  /** Stock is already reserved by createCheckout. */
  async handleOrderPaid(
    stripeSessionId: string,
    id: string,
    stripePaymentIntentId: string | null,
  ) {
    // Stripe may deliver an event more than once: only PENDING can become PAID
    await db
      .update(orderTable)
      .set({ status: "PAID", stripePaymentIntentId, paidAt: now })
      .where(
        and(
          eq(orderTable.id, id),
          eq(orderTable.stripeSessionId, stripeSessionId),
          eq(orderTable.status, "PENDING"),
        ),
      );
    return (await find({ id, stripeSessionId })) ?? new OrderNotFound();
  },

  async cancelPending(stripeSessionId: string, id: string) {
    const restocked = await db.transaction(async (tx) => {
      const [cancelled] = await tx
        .update(orderTable)
        .set({ status: "CANCELLED", closedAt: now })
        .where(
          and(
            eq(orderTable.id, id),
            eq(orderTable.stripeSessionId, stripeSessionId),
            eq(orderTable.status, "PENDING"),
          ),
        )
        .returning({ id: orderTable.id });
      if (!cancelled) {
        return [];
      }
      return await restock(tx, id);
    });
    if (restocked.length) {
      await purge({ stale: [tag.products, ...restocked.map(tag.product)] });
    }
  },

  async get({
    page,
    limit,
    sortBy = "createdAt",
    sortDir = "desc",
    ...filters
  }: OrderModel.getQuery & { userId?: string }) {
    const [items, total] = await Promise.all([
      db.query.order.findMany({
        where: { RAW: (order) => listFilter(filters, order) ?? EmptyFilter },
        orderBy:
          sortBy === "totalAmount"
            ? { totalAmount: sortDir, id: sortDir }
            : { createdAt: sortDir, id: sortDir },
        offset: (page - 1) * limit,
        limit,
        ...this.findOptions,
      }),
      db.$count(orderTable, listFilter(filters)),
    ]);

    return { items, total, page, limit };
  },

  async facets({ q, ...filters }: OrderModel.facetsQuery) {
    const { shippingStatus, totalAmount, createdAt } = orderTable;
    const {
      status: byStatus,
      shipping: byShipping,
      period,
    } = listConditions(filters);
    const is = (orderStatus: OrderModel.OrderStatus) =>
      eq(orderTable.status, orderStatus);
    const ships = (shipping: OrderModel.ShippingStatus) =>
      and(shippable(), eq(shippingStatus, shipping));
    const counted = (...where: (SQL | undefined)[]) =>
      sql<number>`(count(*) filter (where ${and(sql`true`, ...where)}))::int`;
    const summed = (where: SQL | undefined) =>
      sql<number>`coalesce(sum(${totalAmount}) filter (where ${where}), 0)::int`;
    const days = OrderModel.REVENUE_DAYS["30d"];
    const recent = gte(createdAt, sinceShopDay(days - 1));
    const previous = and(
      gte(createdAt, sinceShopDay(2 * days - 1)),
      lt(createdAt, sinceShopDay(days - 1)),
    );
    const [row] = await db
      .select({
        status: {
          PENDING: counted(is("PENDING"), byShipping, period),
          PAID: counted(is("PAID"), byShipping, period),
          FULFILLED: counted(is("FULFILLED"), byShipping, period),
          CANCELLED: counted(is("CANCELLED"), byShipping, period),
          REFUNDED: counted(is("REFUNDED"), byShipping, period),
        },
        shipping: {
          PENDING: counted(ships("PENDING"), byStatus, period),
          SHIPPED: counted(ships("SHIPPED"), byStatus, period),
          DELIVERED: counted(ships("DELIVERED"), byStatus, period),
        },
        revenue: summed(and(paidStatus, recent)),
        previousRevenue: summed(and(paidStatus, previous)),
        paidOrders: counted(and(paidStatus, recent)),
        toFulfil: counted(is("PAID")),
        oldestToFulfil:
          sql<Date | null>`min(${createdAt}) filter (where ${is("PAID")})`.mapWith(
            createdAt,
          ),
        toShip: counted(is("FULFILLED"), ships("PENDING")),
        toShipInPeriod: counted(is("FULFILLED"), ships("PENDING"), period),
        inTransit: counted(is("FULFILLED"), ships("SHIPPED")),
      })
      .from(orderTable)
      .where(listFilter({ q }));
    return row as NonNullable<typeof row>;
  },

  async revenue({ period }: OrderModel.revenueQuery) {
    const { createdAt, id, totalAmount } = orderTable;
    const days = OrderModel.REVENUE_DAYS[period];
    const rows = await db
      .select({
        date: sql`day::date::text`.mapWith((day) => new Date(String(day))),
        revenue: sql<number>`coalesce(sum(${totalAmount}), 0)::int`,
        orders: sql<number>`count(${id})::int`,
      })
      .from(
        sql`generate_series(${shopDay(2 * days - 1)}::timestamp, ${shopToday}::timestamp, interval '1 day') as day`,
      )
      .leftJoin(
        orderTable,
        and(
          paidStatus,
          gte(createdAt, sinceShopDay(2 * days - 1)),
          sql`(${createdAt} at time zone ${zone})::date = day::date`,
        ),
      )
      .groupBy(sql`day`)
      .orderBy(sql`day`);
    return {
      days: rows.slice(days),
      previousRevenue: rows
        .slice(0, days)
        .reduce((sum, { revenue }) => sum + revenue, 0),
    };
  },

  async getById(query: uuidGuard & { userId?: string }) {
    return (await find(query)) ?? new OrderNotFound();
  },

  async updateStatus({
    id,
    status: orderStatus,
  }: OrderModel.updateStatusBody & uuidGuard) {
    const current = await find({ id });
    if (!current) {
      return new OrderNotFound();
    }
    const refused = transitionError(current.status, orderStatus);
    if (refused) {
      return refused;
    }
    if (orderStatus === "CANCELLED") {
      if (!(await closeStripeCheckout(current.stripeSessionId))) {
        return new OrderAlreadyPaid();
      }
      await this.cancelPending(current.stripeSessionId, id);
      return (await find({ id })) ?? new OrderNotFound();
    }
    if (orderStatus === "REFUNDED") {
      const { stripePaymentIntentId } = current;
      if (!stripePaymentIntentId) {
        return new NoPaymentToRefund();
      }
      const refund = await refundStripePayment(stripePaymentIntentId);
      if (refund === "succeeded") {
        return await this.handleOrderRefunded(stripePaymentIntentId);
      }
      return refund === "pending" || refund === "requires_action"
        ? new RefundPending()
        : new RefundFailed();
    }
    const [updated] = await db
      .update(orderTable)
      .set({ status: orderStatus, fulfilledAt: now })
      .where(and(eq(orderTable.id, id), eq(orderTable.status, current.status)))
      .returning({ id: orderTable.id });
    if (!updated) {
      return new OrderStatusChanged();
    }
    return (await find({ id })) ?? new OrderNotFound();
  },

  async handleOrderRefunded(stripePaymentIntentId: string) {
    const restocked = await db.transaction(async (tx) => {
      const [refunded] = await tx
        .update(orderTable)
        .set({ status: "REFUNDED", closedAt: now })
        .where(
          and(
            eq(orderTable.stripePaymentIntentId, stripePaymentIntentId),
            inArray(orderTable.status, ["PAID", "FULFILLED"]),
          ),
        )
        .returning({
          id: orderTable.id,
          shippingStatus: orderTable.shippingStatus,
        });
      return refunded?.shippingStatus === "PENDING"
        ? await restock(tx, refunded.id)
        : [];
    });
    if (restocked.length) {
      await purge({ stale: [tag.products, ...restocked.map(tag.product)] });
    }
    return (
      (await db.query.order.findFirst({
        where: { stripePaymentIntentId },
        ...this.findOptions,
      })) ?? new OrderNotFound()
    );
  },

  async updateShipping({
    id,
    ...shipping
  }: OrderModel.updateShippingBody & uuidGuard) {
    const shipped = shipping.shippingStatus === "SHIPPED";
    const from = shipped ? "PENDING" : "SHIPPED";
    const [updated] = await db
      .update(orderTable)
      .set({
        ...shipping,
        ...(shipped ? { shippedAt: now } : { deliveredAt: now }),
      })
      .where(
        and(
          eq(orderTable.id, id),
          eq(orderTable.status, "FULFILLED"),
          eq(orderTable.shippingStatus, from),
        ),
      )
      .returning({ id: orderTable.id });
    const order = await find({ id });
    if (!order) {
      return new OrderNotFound();
    }
    if (!updated) {
      return new InvalidShippingTransition(
        `Only a FULFILLED order with ${from} shipping can become ${shipping.shippingStatus}`,
      );
    }
    if (shipped && resend) {
      await resend.emails.send({
        from: "Spice World <orders@spiceworld.com>",
        to: order.user.email as string,
        subject: `Votre commande #${order.number} a été expédiée`,
        html: `<p>Bonne nouvelle ! Votre commande a été expédiée.</p><p>Numéro de suivi : ${Bun.escapeHTML(shipping.trackingNumber)}</p>`,
      });
    }
    return order;
  },
};

type CartLine = Omit<typeof orderItemTable.$inferInsert, "id" | "orderId">;

const readCart = (tx: Tx | typeof db, variantIds: string[]) =>
  tx
    .select({
      id: productVariantTable.id,
      sku: productVariantTable.sku,
      label: sql<string | null>`(
        select string_agg(${attributeValueTable.value}, ' · ' order by ${attributeValueTable.id})
        from ${attributeValueToProductVariantTable}
        join ${attributeValueTable} on ${attributeValueTable.id} = ${attributeValueToProductVariantTable.a}
        where ${attributeValueToProductVariantTable.b} = ${productVariantTable.id}
      )`,
      price: productVariantTable.price,
      inventoryId: productVariantTable.inventoryId,
      stockUsage: productVariantTable.stockUsage,
      quantity: inventoryTable.quantity,
      productId: productTable.id,
      productName: productTable.name,
      productStatus: productTable.status,
    })
    .from(productVariantTable)
    .innerJoin(productTable, eq(productTable.id, productVariantTable.productId))
    .innerJoin(
      inventoryTable,
      eq(inventoryTable.id, productVariantTable.inventoryId),
    )
    .where(inArray(productVariantTable.id, variantIds));

function priceCart(
  items: OrderModel.checkoutBody["items"],
  rows: Awaited<ReturnType<typeof readCart>>,
  lockedIds?: Set<string>,
) {
  const byId = new Map(rows.map((row) => [row.id, row]));
  const demand = new Map<string, number>();
  const lines: CartLine[] = [];
  for (const { variantId, quantity } of items) {
    const variant = byId.get(variantId);
    if (
      variant?.productStatus !== "PUBLISHED" ||
      (lockedIds && !lockedIds.has(variant.inventoryId))
    ) {
      return new VariantNotAvailable(
        `Variant ${variantId} is not available for purchase`,
      );
    }
    const needed =
      (demand.get(variant.inventoryId) ?? 0) + quantity * variant.stockUsage;
    if (variant.quantity < needed) {
      return new InsufficientStock(
        `Insufficient stock for variant ${variantId}`,
      );
    }
    demand.set(variant.inventoryId, needed);
    lines.push({
      productId: variant.productId,
      productName: variant.productName,
      variantId,
      variantName: variant.label,
      variantSku: variant.sku,
      inventoryId: variant.inventoryId,
      stockUsage: variant.stockUsage,
      unitPrice: variant.price,
      quantity,
      totalPrice: variant.price * quantity,
    });
  }
  const subtotalAmount = lines.reduce(
    (sum, { totalPrice }) => sum + totalPrice,
    0,
  );
  const shippingAmount = subtotalAmount > 5000 ? 0 : 500;
  return { lines, subtotalAmount, shippingAmount };
}

const stripeItems = ({
  lines,
  shippingAmount,
}: {
  lines: CartLine[];
  shippingAmount: number;
}) => [
  ...lines.map(({ productName, unitPrice, quantity }) => ({
    name: productName,
    priceInCents: unitPrice,
    currency: "EUR",
    quantity,
  })),
  ...(shippingAmount
    ? [
        {
          name: "Livraison",
          priceInCents: shippingAmount,
          currency: "EUR",
          quantity: 1,
        },
      ]
    : []),
];

async function expireUnused(sessionId: string) {
  try {
    await closeStripeCheckout(sessionId);
  } catch (error) {
    log.warn({
      message: "Unused Stripe session not expired",
      sessionId,
      error,
    });
  }
}

function transitionError(
  from: OrderModel.OrderStatus,
  to: OrderModel.OrderStatus,
) {
  if (OrderModel.NEXT_STATUSES[from].includes(to)) {
    return;
  }
  return to === "CANCELLED" && (from === "PAID" || from === "FULFILLED")
    ? new OrderRequiresRefund()
    : new InvalidStatusTransition(`A ${from} order cannot become ${to}`);
}

const PERIODS = {
  "1d": "1 day",
  "7d": "7 days",
  "30d": "30 days",
  "90d": "90 days",
  "365d": "365 days",
} satisfies Record<OrderModel.OrderPeriod, string>;

const shippable = (order = orderTable) =>
  inArray(order.status, ["PAID", "FULFILLED"]);

const listConditions = (
  {
    userId,
    status: orderStatus,
    shipping,
    period,
    q,
  }: OrderModel.facetsQuery & { userId?: string },
  order = orderTable,
) => ({
  userId: userId ? eq(order.userId, userId) : undefined,
  status: orderStatus && eq(order.status, orderStatus),
  shipping:
    shipping && and(shippable(order), inArray(order.shippingStatus, shipping)),
  period:
    period && sql`${order.createdAt} > now() - ${PERIODS[period]}::interval`,
  q: q
    ? or(
        eq(sql`${order.number}::text`, q),
        inArray(
          order.userId,
          db
            .select({ id: userTable.id })
            .from(userTable)
            .where(
              or(
                ilike(userTable.email, likePattern(q)),
                ilike(userTable.name, likePattern(q)),
              ),
            ),
        ),
      )
    : undefined,
});

const listFilter = (
  query: Parameters<typeof listConditions>[0],
  order = orderTable,
) => and(...Object.values(listConditions(query, order)));

async function restock(tx: Tx, orderId: string) {
  await tx
    .select({ id: inventoryTable.id })
    .from(inventoryTable)
    .where(
      inArray(
        inventoryTable.id,
        tx
          .select({ id: orderItemTable.inventoryId })
          .from(orderItemTable)
          .where(eq(orderItemTable.orderId, orderId)),
      ),
    )
    .orderBy(asc(inventoryTable.id))
    .for("update");
  return await moveStock(tx, orderId, 1);
}

async function moveStock(tx: Tx, orderId: string, direction: 1 | -1) {
  const ordered = tx
    .select({
      inventoryId: orderItemTable.inventoryId,
      quantity:
        sql`sum(${orderItemTable.quantity} * ${orderItemTable.stockUsage})`.as(
          "quantity",
        ),
    })
    .from(orderItemTable)
    .where(eq(orderItemTable.orderId, orderId))
    .groupBy(orderItemTable.inventoryId)
    .as("ordered");
  const moved = await tx
    .update(inventoryTable)
    .set({
      quantity: sql`${inventoryTable.quantity} + ${direction}::int * ${ordered.quantity}`,
    })
    .from(ordered)
    .where(eq(ordered.inventoryId, inventoryTable.id))
    .returning({ productId: inventoryTable.productId });
  const productIds = [...new Set(moved.map(({ productId }) => productId))];
  await refreshListing(tx, productIds);
  return productIds;
}
