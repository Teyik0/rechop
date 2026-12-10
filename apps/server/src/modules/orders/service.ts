import { addressValidation } from "@spice-world/server/lib/address-validation";
import type { Purge } from "@spice-world/server/lib/cdn";
import { purge, purgeOnSuccess } from "@spice-world/server/lib/cdn";
import type { Tx } from "@spice-world/server/lib/db";
import { catchConstraints, db, rowColumn } from "@spice-world/server/lib/db";
import { shopOrigins } from "@spice-world/server/lib/env";
import type { Mutation } from "@spice-world/server/lib/sync";
import type { SQL } from "drizzle-orm";
import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  inArray,
  lt,
  or,
  sql,
} from "drizzle-orm";
import { status } from "elysia";
import { log } from "evlog";

import {
  discountCodeTable,
  discountTable,
  orderDiscountTable,
  orderItemInventoryTable,
  orderItemTable,
  orderTable,
  productVariantTable,
} from "../../../drizzle/schema";
import { removeOrdered } from "../carts/helpers/ordered";
import { DiscountExhausted, DiscountHeld } from "../discounts/errors";
import { limitAttempts } from "../discounts/helpers/attempts";
import { isGift } from "../discounts/helpers/engine";
import { readOffers } from "../discounts/helpers/redeem";
import { availableLocale } from "../locales/helpers/queries";
import { InsufficientStock } from "../products/errors";
import { lockStock } from "../products/helpers/stock";
import type { uuidGuard } from "../shared";
import {
  CHECKOUT_HOLD_MS,
  HOLD_REPLACEABLE_AFTER,
  PAID_STATUSES,
  STALE_BATCH,
} from "./constants";
import {
  AddressNotFound,
  AddressUnconfirmed,
  ChoiceOutOfStock,
  InvalidShippingTransition,
  NoPaymentToRefund,
  OrderAlreadyPaid,
  OrderNotFound,
  OrderStatusChanged,
  PaymentAmountMismatch,
  PaymentAmountMissing,
  PriceChanged,
  RefundFailed,
  RefundPending,
  ShopOriginRequired,
  StripeUnavailable,
} from "./errors";
import {
  bundleChildren,
  lockPicked,
  pickedProducts,
  planVariants,
} from "./helpers/bundles";
import type { CartItem } from "./helpers/cart";
import {
  lineInventories,
  priceCart,
  readCovers,
  readLines,
  readOffered,
  unseenTotal,
} from "./helpers/cart";
import { couponName, moveUses } from "./helpers/discounts";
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
import { journalOrderChange } from "./helpers/sync";
import { transitionError } from "./helpers/transitions";
import * as OrderModel from "./model";
import {
  checkoutSession,
  closeStripeCheckout,
  createStripeCheckout,
  deleteStripeCoupon,
  expireUnused,
  refundStripePayment,
  stripeItems,
} from "./stripe";

export const orderService = {
  findOptions,

  async createCheckout(
    mutation: Mutation,
    {
      userId,
      ip,
      locale,
      items,
      shippingAddress,
      addressConfirmed,
      discountCode,
      origin,
      expectedTotal,
    }: OrderModel.checkoutBody & {
      userId: string;
      ip?: string | null;
      origin: string;
    },
  ) {
    if (!shopOrigins.includes(origin)) {
      return new ShopOriginRequired();
    }
    const unavailable = await availableLocale(locale);
    if (unavailable) {
      return unavailable;
    }
    const verdict = await addressValidation.check(shippingAddress);
    if (verdict === "FIX") {
      return new AddressNotFound();
    }
    if (verdict === "CONFIRM" && !addressConfirmed) {
      return new AddressUnconfirmed();
    }
    const lineItems = items.map((item, index) => ({
      ...item,
      key: String(index),
    }));
    const readCode = (tx: Tx | typeof db, lock = false) =>
      readOffers(
        tx,
        {
          code: discountCode,
          locale,
          userId,
          variantIds: items.map(({ variantId }) => variantId),
          releasable: !lock,
        },
        lock,
      );
    let quoteItems: CartItem[] = lineItems;
    const quoteCart = async () => {
      const offers = await readCode(db);
      if (offers instanceof Error) {
        return offers;
      }
      const quoted = priceCart(
        lineItems,
        await readOffered(db, lineItems, offers, locale),
        offers,
      );
      if (!(quoted instanceof Error)) {
        quoteItems = [
          ...lineItems,
          ...quoted.lines.flatMap(({ key, variantId, quantity }) =>
            isGift(key) ? [{ key, variantId, quantity }] : [],
          ),
        ];
      }
      return quoted;
    };
    if (discountCode) {
      const limited = await limitAttempts(userId, ip);
      if (limited) {
        return limited;
      }
    }
    await this.releaseHolds(userId, { discountCode });
    let quote = await quoteCart();
    if (
      quote instanceof InsufficientStock ||
      quote instanceof ChoiceOutOfStock ||
      quote instanceof DiscountExhausted
    ) {
      await this.reconcileExpired(
        quote instanceof DiscountExhausted ? discountCode : undefined,
      );
      quote = await quoteCart();
    }
    if (quote instanceof Error) {
      return quote;
    }
    const unseen = unseenTotal(quote, expectedTotal);
    if (unseen) {
      return unseen;
    }
    await this.releaseHolds(userId, {
      automaticIds: quote.promotions.flatMap((promotion) =>
        promotion.code === null && promotion.status === "applied"
          ? [promotion.discountId]
          : [],
      ),
    });
    const orderId = Bun.randomUUIDv7();
    const expiresAt = new Date(Date.now() + CHECKOUT_HOLD_MS);
    const checkout = await createStripeCheckout({
      items: stripeItems(
        quote,
        await readCovers(db, [
          ...new Set(quote.lines.map(({ productId }) => productId)),
        ]),
      ),
      metadata: { orderId },
      expiresAt,
      origin,
      locale,
      discount: quote.discountAmount
        ? { name: couponName(quote.promotions), amount: quote.discountAmount }
        : undefined,
    });
    if (!checkout) {
      return new StripeUnavailable();
    }

    let restocked: Purge = {};
    let placed = false;
    try {
      const result = await catchConstraints(
        [DiscountExhausted, DiscountHeld],
        mutation(async (tx) => {
          const seen = await readLines(tx, quoteItems, locale);
          const locked = await lockStock(tx, lineInventories(seen));
          await tx
            .select({ id: productVariantTable.id })
            .from(productVariantTable)
            .where(
              inArray(productVariantTable.id, [
                ...new Set([
                  ...quoteItems.map(({ variantId }) => variantId),
                  ...planVariants(seen.plans),
                ]),
              ]),
            )
            .orderBy(asc(productVariantTable.id))
            .for("share");
          await lockPicked(tx, pickedProducts(seen.plans), {
            memberships: false,
          });
          const offers = await readCode(tx, true);
          if (offers instanceof Error) {
            return offers;
          }
          const read = await readLines(tx, quoteItems, locale);
          const cart = priceCart(lineItems, read, offers, locked);
          if (cart instanceof Error) {
            return cart;
          }
          if (
            cart.totalAmount !== quote.totalAmount ||
            cart.discountAmount !== quote.discountAmount ||
            cart.lines.length !== quote.lines.length ||
            cart.lines.some(
              (line, i) =>
                line.key !== quote.lines[i]?.key ||
                line.variantId !== quote.lines[i]?.variantId ||
                line.unitPrice !== quote.lines[i]?.unitPrice ||
                line.discountAmount !== quote.lines[i]?.discountAmount,
            )
          ) {
            return new PriceChanged();
          }
          await tx.insert(orderTable).values({
            id: orderId,
            userId,
            locale,
            stripeSessionId: checkout.id,
            expiresAt,
            subtotalAmount: cart.subtotalAmount,
            shippingAmount: cart.shippingAmount,
            discountAmount: cart.discountAmount,
            discountCodeId: cart.code?.codeId,
            discountCode: cart.code?.code,
            stripeCouponId: checkout.couponId,
            totalAmount: cart.totalAmount,
            shippingAddress,
          });
          const lines = cart.lines.map((line) => ({
            ...line,
            id: Bun.randomUUIDv7(),
            orderId,
          }));
          const given = cart.promotions.filter(
            (promotion) => promotion.status === "applied",
          );
          if (given.length) {
            await tx.insert(orderDiscountTable).values(
              given.map(({ discountId, name, amount, shippingAmount }) => ({
                orderId,
                discountId,
                name,
                amount,
                shippingAmount,
              })),
            );
          }
          await tx
            .insert(orderItemTable)
            .values(lines.map(({ stock, currency, key, ...line }) => line));
          const children = lines.flatMap((parent) => {
            const plan = read.plans.get(parent.key);
            return plan
              ? bundleChildren(parent, plan, read.linksOf).map((child) => ({
                  ...child,
                  id: Bun.randomUUIDv7(),
                  orderId,
                  parentId: parent.id,
                }))
              : [];
          });
          if (children.length) {
            await tx
              .insert(orderItemTable)
              .values(children.map(({ stock, ...child }) => child));
          }
          const reserved = [
            ...lines.filter((line) => !read.plans.has(line.key)),
            ...children,
          ].flatMap(({ id, stock }) =>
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
          await moveUses(tx, orderId, 1);
          return status("Created", {
            order: (await find({ id: orderId }, tx)) as OrderModel.orderResult,
            checkoutUrl: checkout.url,
          });
        }),
      );
      placed = !(result instanceof Error);
      return await purgeOnSuccess(result, restocked);
    } finally {
      if (!placed) {
        await expireUnused(checkout.id);
        if (checkout.couponId) {
          await deleteStripeCoupon(checkout.couponId);
        }
      }
    }
  },

  async releaseHolds(
    userId: string,
    {
      discountCode,
      automaticIds = [],
    }: { discountCode?: string; automaticIds?: string[] },
  ) {
    const ofCode = discountCode
      ? inArray(
          orderTable.discountCodeId,
          db
            .select({ id: discountCodeTable.id })
            .from(discountCodeTable)
            .innerJoin(
              discountTable,
              eq(discountTable.id, discountCodeTable.discountId),
            )
            .where(
              or(
                eq(discountCodeTable.code, discountCode),
                and(
                  eq(discountTable.oncePerCustomer, true),
                  inArray(
                    discountCodeTable.discountId,
                    db
                      .select({ id: discountCodeTable.discountId })
                      .from(discountCodeTable)
                      .where(eq(discountCodeTable.code, discountCode)),
                  ),
                ),
              ),
            ),
        )
      : undefined;
    const ofAutomatic = automaticIds.length
      ? inArray(
          orderTable.id,
          db
            .select({ id: orderDiscountTable.orderId })
            .from(orderDiscountTable)
            .innerJoin(
              discountTable,
              eq(discountTable.id, orderDiscountTable.discountId),
            )
            .where(
              and(
                inArray(discountTable.id, automaticIds),
                eq(discountTable.automatic, true),
                eq(discountTable.oncePerCustomer, true),
              ),
            ),
        )
      : undefined;
    if (!(ofCode || ofAutomatic)) {
      return;
    }
    const held = await db
      .select({ id: orderTable.id, sessionId: orderTable.stripeSessionId })
      .from(orderTable)
      .where(
        and(
          eq(orderTable.userId, userId),
          eq(orderTable.status, "PENDING"),
          lt(
            orderTable.createdAt,
            sql`now() - ${HOLD_REPLACEABLE_AFTER}::interval`,
          ),
          or(ofCode, ofAutomatic),
        ),
      );
    await Promise.all(
      held.map(async ({ id, sessionId }) => {
        try {
          if (await closeStripeCheckout(sessionId)) {
            await this.cancelPending(sessionId, id);
          }
        } catch (error) {
          log.warn({ message: "Held order not released", id, error });
        }
      }),
    );
  },

  async reconcileExpired(discountCode?: string) {
    const stale = await db
      .select({ id: orderTable.id, sessionId: orderTable.stripeSessionId })
      .from(orderTable)
      .where(
        and(
          eq(orderTable.status, "PENDING"),
          lt(orderTable.expiresAt, sql`now()`),
          discountCode
            ? inArray(
                orderTable.discountCodeId,
                db
                  .select({ id: discountCodeTable.id })
                  .from(discountCodeTable)
                  .where(eq(discountCodeTable.code, discountCode)),
              )
            : undefined,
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
              session.amount_total,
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

  async handleOrderPaid(
    stripeSessionId: string,
    id: string,
    stripePaymentIntentId: string | null,
    amountTotal: number | null,
  ) {
    if (amountTotal === null) {
      return new PaymentAmountMissing();
    }
    const paid = await db.transaction(async (tx) => {
      const [order] = await tx
        .update(orderTable)
        .set({ status: "PAID", stripePaymentIntentId, paidAt: now })
        .where(
          and(
            eq(orderTable.id, id),
            eq(orderTable.stripeSessionId, stripeSessionId),
            eq(orderTable.status, "PENDING"),
            eq(orderTable.totalAmount, amountTotal),
          ),
        )
        .returning({
          couponId: orderTable.stripeCouponId,
          userId: orderTable.userId,
          discountCodeId: orderTable.discountCodeId,
        });
      if (order) {
        await removeOrdered(tx, { ...order, orderId: id });
      }
      return order;
    });
    if (paid) {
      await journalOrderChange({ id, userId: paid.userId, stockMoved: false });
    }
    if (paid?.couponId) {
      await deleteStripeCoupon(paid.couponId);
    }
    const order = await find({ id, stripeSessionId });
    if (!order) {
      return new OrderNotFound();
    }
    if (order.status === "PENDING" && order.totalAmount !== amountTotal) {
      log.error({ message: "Paid amount differs from the order total", id });
      if (
        !stripePaymentIntentId ||
        (await refundStripePayment(stripePaymentIntentId)) === "succeeded"
      ) {
        await this.cancelPending(stripeSessionId, id);
      }
      return new PaymentAmountMismatch();
    }
    return order;
  },

  async cancelPending(stripeSessionId: string, id: string) {
    const { restocked, couponId, userId } = await db.transaction(async (tx) => {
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
        .returning({
          couponId: orderTable.stripeCouponId,
          userId: orderTable.userId,
        });
      if (!cancelled) {
        return { restocked: {}, couponId: null, userId: null };
      }
      await lockOrderStock(tx, id);
      const released = await moveStock(tx, id, "release");
      await moveUses(tx, id, -1);
      return { restocked: released, ...cancelled };
    });
    await purge(restocked);
    if (userId) {
      await journalOrderChange({ id, userId, stockMoved: true });
    }
    if (couponId) {
      await deleteStripeCoupon(couponId);
    }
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

  async facets({
    q,
    userId,
    inventoryId,
    discountId,
    ...filters
  }: OrderModel.facetsQuery) {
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
      .where(listFilter({ q, userId, inventoryId, discountId }));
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
    const refund = await db.transaction(async (tx) => {
      const [refunded] = await tx
        .update(orderTable)
        .set({ status: "REFUNDED", closedAt: now })
        .where(
          and(
            eq(orderTable.stripePaymentIntentId, stripePaymentIntentId),
            inArray(orderTable.status, PAID_STATUSES),
          ),
        )
        .returning({
          id: orderTable.id,
          userId: orderTable.userId,
          shippingStatus: orderTable.shippingStatus,
          from: rowColumn("old", orderTable.status),
        });
      if (!refunded) {
        return {};
      }
      const change = refundStockChange(refunded.from, refunded.shippingStatus);
      if (!change) {
        return { refunded };
      }
      await lockOrderStock(tx, refunded.id);
      return { refunded, moved: await moveStock(tx, refunded.id, change) };
    });
    await purge(refund.moved ?? {});
    if (refund.refunded) {
      await journalOrderChange({
        id: refund.refunded.id,
        userId: refund.refunded.userId,
        stockMoved: Boolean(refund.moved),
      });
    }
    return (
      (await db.query.order.findFirst({
        where: { stripePaymentIntentId },
        ...this.findOptions,
      })) ?? new OrderNotFound()
    );
  },

  async updateShipping(
    mutation: Mutation,
    { id, ...shipping }: OrderModel.updateShippingBody & uuidGuard,
  ) {
    const shipped = shipping.shippingStatus === "SHIPPED";
    const from = shipped ? "PENDING" : "SHIPPED";
    const order = await mutation(async (tx) => {
      const [updated] = await tx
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
      const current = await find({ id }, tx);
      if (!current) {
        return new OrderNotFound();
      }
      if (!updated) {
        return new InvalidShippingTransition(
          `Only a FULFILLED order with ${from} shipping can become ${shipping.shippingStatus}`,
        );
      }
      return current;
    });
    if (order instanceof Error) {
      return order;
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
