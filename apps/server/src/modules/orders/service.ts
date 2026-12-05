import type { Purge } from "@spice-world/server/lib/cdn";
import { purge, purgeOnSuccess } from "@spice-world/server/lib/cdn";
import { db, rowColumn } from "@spice-world/server/lib/db";
import type { SQL } from "drizzle-orm";
import { and, asc, count, desc, eq, gte, inArray, lt, sql } from "drizzle-orm";
import { status } from "elysia";
import { log } from "evlog";

import {
  inventoryTable,
  orderItemInventoryTable,
  orderItemTable,
  orderTable,
  productVariantTable,
  variantInventoryTable,
} from "../../../drizzle/schema";
import { InsufficientStock } from "../products/errors";
import type { uuidGuard } from "../shared";
import { CHECKOUT_HOLD_MS, STALE_BATCH } from "./constants";
import {
  InvalidShippingTransition,
  NoPaymentToRefund,
  OrderAlreadyPaid,
  OrderNotFound,
  OrderStatusChanged,
  PriceChanged,
  RefundFailed,
  RefundPending,
  StripeUnavailable,
} from "./errors";
import { priceCart, readCart, readStock } from "./helpers/cart";
import { resend } from "./helpers/email";
import {
  find,
  findOptions,
  listConditions,
  listFilter,
  now,
  paidStatus,
  shippable,
  shopDay,
  shopToday,
  sinceShopDay,
  zone,
} from "./helpers/queries";
import { lockOrderStock, moveStock, refundStockChange } from "./helpers/stock";
import { transitionError } from "./helpers/transitions";
import * as OrderModel from "./model";
import {
  checkoutSession,
  closeStripeCheckout,
  createStripeCheckout,
  expireUnused,
  refundStripePayment,
  stripeItems,
} from "./stripe";

export const orderService = {
  findOptions,

  async createCheckout({
    userId,
    items,
    shippingAddress,
  }: OrderModel.checkoutBody & { userId: string }) {
    const variantIds = items.map(({ variantId }) => variantId);
    const quoteCart = async () =>
      priceCart(
        items,
        await readCart(db, variantIds),
        await readStock(db, variantIds),
      );
    let quote = await quoteCart();
    if (quote instanceof InsufficientStock) {
      await this.reconcileExpired();
      quote = await quoteCart();
    }
    if (quote instanceof Error) {
      return quote;
    }
    const orderId = Bun.randomUUIDv7();
    const expiresAt = new Date(Date.now() + CHECKOUT_HOLD_MS);
    const checkout = await createStripeCheckout({
      items: stripeItems(quote),
      metadata: { orderId },
      expiresAt,
    });
    if (!checkout) {
      return new StripeUnavailable();
    }

    let restocked: Purge = {};
    let placed = false;
    try {
      const result = await db.transaction(async (tx) => {
        const locked = await tx
          .select({ id: inventoryTable.id })
          .from(inventoryTable)
          .where(
            inArray(
              inventoryTable.id,
              tx
                .select({ id: variantInventoryTable.inventoryId })
                .from(variantInventoryTable)
                .where(inArray(variantInventoryTable.variantId, variantIds)),
            ),
          )
          .orderBy(asc(inventoryTable.id))
          .for("update");
        await tx
          .select({ id: productVariantTable.id })
          .from(productVariantTable)
          .where(inArray(productVariantTable.id, variantIds))
          .orderBy(asc(productVariantTable.id))
          .for("key share");
        const cart = priceCart(
          items,
          await readCart(tx, variantIds),
          await readStock(tx, variantIds),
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
          expiresAt,
          subtotalAmount: cart.subtotalAmount,
          shippingAmount: cart.shippingAmount,
          totalAmount: cart.subtotalAmount + cart.shippingAmount,
          shippingAddress,
        });
        const lines = cart.lines.map((line) => ({
          ...line,
          id: Bun.randomUUIDv7(),
          orderId,
        }));
        await tx
          .insert(orderItemTable)
          .values(lines.map(({ stock, currency, ...line }) => line));
        const reserved = lines.flatMap(({ id, stock }) =>
          stock.map((link) => ({
            ...link,
            id: Bun.randomUUIDv7(),
            orderItemId: id,
          })),
        );
        if (reserved.length) {
          await tx.insert(orderItemInventoryTable).values(reserved);
        }
        restocked = await moveStock(tx, orderId, "reserve");
        return status("Created", {
          order: (await find({ id: orderId }, tx)) as OrderModel.orderResult,
          checkoutUrl: checkout.url,
        });
      });
      placed = !(result instanceof Error);
      return await purgeOnSuccess(result, restocked);
    } finally {
      if (!placed) {
        await expireUnused(checkout.id);
      }
    }
  },

  async reconcileExpired() {
    const stale = await db
      .select({ id: orderTable.id, sessionId: orderTable.stripeSessionId })
      .from(orderTable)
      .where(
        and(
          eq(orderTable.status, "PENDING"),
          lt(orderTable.expiresAt, sql`now()`),
        ),
      )
      .orderBy(sql`random()`)
      .limit(STALE_BATCH);
    await Promise.all(
      stale.map(async ({ id, sessionId }) => {
        try {
          const session = await checkoutSession(sessionId);
          if (
            session.status === "complete" &&
            session.payment_status !== "unpaid"
          ) {
            await this.handleOrderPaid(
              sessionId,
              id,
              typeof session.payment_intent === "string"
                ? session.payment_intent
                : null,
            );
          }
          if (session.status === "expired") {
            await this.cancelPending(sessionId, id);
          }
        } catch (error) {
          log.warn({ message: "Expired order not settled", id, error });
        }
      }),
    );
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
        return {};
      }
      await lockOrderStock(tx, id);
      return await moveStock(tx, id, "release");
    });
    await purge(restocked);
  },

  async get({
    skip,
    take,
    sortBy = "createdAt",
    sortDir = "desc",
    ...filters
  }: OrderModel.getQuery) {
    const direction = sortDir === "asc" ? asc : desc;
    const ids = (
      await db
        .select({ id: orderTable.id })
        .from(orderTable)
        .where(listFilter(filters))
        .orderBy(direction(orderTable[sortBy]), direction(orderTable.id))
        .offset(skip ?? 0)
        .limit(take ?? 25)
    ).map(({ id }) => id);
    const orders = await db.query.order.findMany({
      where: { id: { in: ids } },
      ...this.findOptions,
    });
    const byId = new Map(orders.map((order) => [order.id, order]));
    return ids.flatMap((id) => byId.get(id) ?? []);
  },

  async facets({ q, userId, inventoryId, ...filters }: OrderModel.facetsQuery) {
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
      .where(listFilter({ q, userId, inventoryId }));
    return row as NonNullable<typeof row>;
  },

  async revenue({ period }: OrderModel.revenueQuery) {
    const { createdAt, id, totalAmount } = orderTable;
    const days = OrderModel.REVENUE_DAYS[period];
    const rows = await db
      .select({
        date: sql`day::date::text`.mapWith((day) => new Date(String(day))),
        revenue: sql<number>`coalesce(sum(${totalAmount}), 0)::int`,
        orders: count(id),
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
    const fulfilled = await db.transaction(async (tx) => {
      const [updated] = await tx
        .update(orderTable)
        .set({ status: orderStatus, fulfilledAt: now })
        .where(
          and(eq(orderTable.id, id), eq(orderTable.status, current.status)),
        )
        .returning({ id: orderTable.id });
      if (!updated) {
        return new OrderStatusChanged();
      }
      await lockOrderStock(tx, id);
      return await moveStock(tx, id, "fulfil");
    });
    if (fulfilled instanceof Error) {
      return fulfilled;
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
          from: rowColumn("old", orderTable.status),
        });
      const change =
        refunded && refundStockChange(refunded.from, refunded.shippingStatus);
      if (!(refunded && change)) {
        return {};
      }
      await lockOrderStock(tx, refunded.id);
      return await moveStock(tx, refunded.id, change);
    });
    await purge(restocked);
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
