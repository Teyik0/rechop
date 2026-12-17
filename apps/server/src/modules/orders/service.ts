import { addressValidation } from "@rechop/server/lib/address-validation";
import type { Purge } from "@rechop/server/lib/cdn";
import { purge } from "@rechop/server/lib/cdn";
import type { Tx } from "@rechop/server/lib/db";
import {
  catchConstraints,
  orderTenant,
  paymentTenant,
  rowColumn,
  SNAPSHOT,
  withTenant,
} from "@rechop/server/lib/db";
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
import { QueryBuilder } from "drizzle-orm/pg-core";
import { status } from "elysia";
import { log } from "evlog";

import {
  discountCodeTable,
  discountTable,
  orderDiscountTable,
  orderTable,
  productVariantTable,
  storeTable,
} from "../../../drizzle/schema";
import { removeOrdered } from "../carts/helpers/ordered";
import { DiscountExhausted, DiscountHeld } from "../discounts/errors";
import { limitAttempts } from "../discounts/helpers/attempts";
import { isGift } from "../discounts/helpers/engine";
import { readOffers } from "../discounts/helpers/redeem";
import { availableLocale } from "../locales/helpers/queries";
import { allocate } from "../locations/helpers/allocation";
import { lockSelling } from "../locations/helpers/queries";
import { storePricing } from "../price-lists/helpers/queries";
import { RELINKED } from "../products/constants";
import { InsufficientStock } from "../products/errors";
import { refreshMoved } from "../products/helpers/listing";
import { lockStock, settle } from "../products/helpers/stock";
import type { uuidGuard } from "../shared";
import { CHECKOUT_HOLD_MS, PAID_STATUSES, STALE_BATCH } from "./constants";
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
  StripeUnavailable,
} from "./errors";
import {
  insertOrderRows,
  lockPicked,
  orderRows,
  pickedProducts,
  planVariants,
} from "./helpers/bundles";
import type { CartItem } from "./helpers/cart";
import {
  lineInventories,
  priceCart,
  quoteChanged,
  readCovers,
  readLines,
  readOffered,
  unseenTotal,
} from "./helpers/cart";
import { couponName, moveUses } from "./helpers/discounts";
import { resend } from "./helpers/email";
import {
  heldBy,
  lockReplaced,
  releaseReplaced,
  replaceable,
  stockIn,
} from "./helpers/holds";
import { nextOrderNumber } from "./helpers/number";
import type { OrderScope } from "./helpers/queries";
import {
  findOptions,
  forShopper,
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
import { largestFirst } from "./helpers/sales";
import {
  lockOrderStock,
  moveStock,
  orderStock,
  refundStockChange,
  shiftStock,
} from "./helpers/stock";
import { findOwnOrder } from "./helpers/tenants";
import { transitionError } from "./helpers/transitions";
import { paidAmount, refundedOrders } from "./metrics";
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

  async createCheckout({
    organizationId,
    storeId,
    userId,
    ip,
    locale,
    items,
    shippingAddress,
    addressConfirmed,
    discountCode,
    origin,
    expected,
  }: OrderModel.checkoutBody & {
    organizationId: string;
    storeId: string;
    userId: string;
    ip?: string | null;
    origin: string;
  }) {
    const unavailable = await withTenant(
      organizationId,
      (tx) => availableLocale(tx, locale),
      SNAPSHOT,
    );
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
    const readCode = (tx: Tx, releasing?: SQL, lock = false) =>
      readOffers(
        tx,
        {
          code: discountCode,
          locale,
          userId,
          variantIds: items.map(({ variantId }) => variantId),
          releasing,
        },
        lock,
      );
    let quoteItems: CartItem[] = lineItems;
    const quoteCart = async () => {
      const quoted = await withTenant(
        organizationId,
        async (tx) => {
          const pricing = await storePricing(tx, storeId);
          if (pricing instanceof Error) {
            return pricing;
          }
          const offers = await readCode(tx, replaceable(userId));
          if (offers instanceof Error) {
            return offers;
          }
          const priced = priceCart(
            lineItems,
            await readOffered(
              tx,
              lineItems,
              offers,
              locale,
              pricing,
              await heldBy(tx, { storeId, userId }, pricing.stockPoolId),
            ),
            offers,
          );
          return priced instanceof Error
            ? priced
            : { ...priced, currency: pricing.currency };
        },
        SNAPSHOT,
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
    let quote = await quoteCart();
    if (
      quote instanceof InsufficientStock ||
      quote instanceof ChoiceOutOfStock ||
      quote instanceof DiscountExhausted
    ) {
      await this.reconcileExpired(
        organizationId,
        quote instanceof DiscountExhausted ? discountCode : undefined,
      );
      quote = await quoteCart();
    }
    if (quote instanceof Error) {
      return quote;
    }
    const unseen = unseenTotal(quote, expected);
    if (unseen) {
      return unseen;
    }
    const orderId = Bun.randomUUIDv7();
    const expiresAt = new Date(Date.now() + CHECKOUT_HOLD_MS);
    const checkout = await createStripeCheckout({
      items: stripeItems(
        quote,
        await withTenant(
          organizationId,
          (tx) =>
            readCovers(tx, [
              ...new Set(quote.lines.map(({ productId }) => productId)),
            ]),
          SNAPSHOT,
        ),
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
    let replacedCoupons: string[] = [];
    let placed = false;
    try {
      const closed = await this.closeHolds(organizationId, userId, {
        storeId,
        discountCode,
        automaticIds: quote.promotions.flatMap((promotion) =>
          promotion.code === null && promotion.status === "applied"
            ? [promotion.discountId]
            : [],
        ),
      });
      const result = await settle(() =>
        catchConstraints(
          [DiscountExhausted, DiscountHeld],
          withTenant(organizationId, async (tx) => {
            const replaced = await lockReplaced(tx, closed);
            const pricing = await storePricing(tx, storeId, true);
            if (pricing instanceof Error) {
              return pricing;
            }
            const pool = await lockSelling(
              tx,
              pricing.stockPoolId,
              replaced.stock.map(({ locationId }) => locationId),
            );
            const seen = await readLines(tx, quoteItems, locale, pricing);
            const locked = await lockStock(tx, [
              ...lineInventories(seen),
              ...replaced.stock.flatMap(({ inventoryId }) => inventoryId ?? []),
            ]);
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
            const offers = await readCode(tx, replaced.releasing, true);
            if (offers instanceof Error) {
              return offers;
            }
            const read = await readLines(
              tx,
              quoteItems,
              locale,
              pricing,
              stockIn(replaced.stock, pool),
            );
            if (lineInventories(read).some((id) => !locked.has(id))) {
              return RELINKED;
            }
            const cart = priceCart(lineItems, read, offers);
            if (cart instanceof Error) {
              return cart;
            }
            if (quoteChanged(cart, quote)) {
              return new PriceChanged();
            }
            const rows = orderRows(cart.lines, read.plans, read.linksOf, {
              orderId,
              newId: Bun.randomUUIDv7,
            });
            const freed = await releaseReplaced(tx, replaced);
            const taken = await allocate(
              tx,
              pricing.stockPoolId,
              rows.stock,
              Bun.randomUUIDv7,
            );
            restocked = await refreshMoved(
              tx,
              [...freed, ...(await shiftStock(tx, taken, "reserve"))],
              organizationId,
            );
            replacedCoupons = replaced.couponIds;
            await moveUses(tx, cart.code?.codeId, 1);
            await tx.insert(orderTable).values({
              id: orderId,
              storeId,
              number: await nextOrderNumber(tx, storeId),
              userId,
              locale,
              currency: pricing.currency,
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
            await insertOrderRows(tx, { ...rows, stock: taken });
            return orderId;
          }),
        ),
      );
      placed = !(result instanceof Error);
      if (result instanceof Error) {
        return result;
      }
      await purge(organizationId, restocked);
      await Promise.all(replacedCoupons.map(deleteStripeCoupon));
      return status("Created", {
        order: forShopper(
          (await findOwnOrder(organizationId, {
            id: orderId,
          })) as OrderModel.orderResult,
        ),
        checkoutUrl: checkout.url,
      });
    } finally {
      if (!placed) {
        await expireUnused(checkout.id);
        if (checkout.couponId) {
          await deleteStripeCoupon(checkout.couponId);
        }
      }
    }
  },

  async closeHolds(
    organizationId: string,
    userId: string,
    {
      storeId,
      discountCode,
      automaticIds,
    }: { storeId: string; discountCode?: string; automaticIds: string[] },
  ) {
    const ofCode = discountCode
      ? inArray(
          orderTable.discountCodeId,
          new QueryBuilder()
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
                    new QueryBuilder()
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
          new QueryBuilder()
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
    const held = await withTenant(organizationId, (tx) =>
      tx
        .select({ id: orderTable.id, sessionId: orderTable.stripeSessionId })
        .from(orderTable)
        .where(
          and(
            replaceable(userId),
            or(eq(orderTable.storeId, storeId), ofCode, ofAutomatic),
          ),
        ),
    );
    const closed = await Promise.all(
      held.map(async ({ id, sessionId }) => {
        try {
          return (await closeStripeCheckout(sessionId)) ? [id] : [];
        } catch (error) {
          log.warn({ message: "Held order not released", id, error });
          return [];
        }
      }),
    );
    return closed.flat();
  },

  async reconcileExpired(organizationId: string, discountCode?: string) {
    const stale = await withTenant(organizationId, (tx) =>
      tx
        .select({ id: orderTable.id, sessionId: orderTable.stripeSessionId })
        .from(orderTable)
        .where(
          and(
            eq(orderTable.status, "PENDING"),
            lt(orderTable.expiresAt, sql`now()`),
            discountCode
              ? inArray(
                  orderTable.discountCodeId,
                  tx
                    .select({ id: discountCodeTable.id })
                    .from(discountCodeTable)
                    .where(eq(discountCodeTable.code, discountCode)),
                )
              : undefined,
          ),
        )
        .orderBy(sql`random()`)
        .limit(STALE_BATCH),
    );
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
              organizationId,
            );
          }
          if (session.status === "expired") {
            await this.cancelPending(sessionId, id, organizationId);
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
    known?: string,
  ) {
    if (amountTotal === null) {
      return new PaymentAmountMissing();
    }
    const organizationId = known ?? (await orderTenant(id));
    if (!organizationId) {
      return new OrderNotFound();
    }
    const paid = await withTenant(organizationId, async (tx) => {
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
          currency: orderTable.currency,
          storeId: orderTable.storeId,
          userId: orderTable.userId,
          discountCodeId: orderTable.discountCodeId,
        });
      if (order) {
        await removeOrdered(tx, { ...order, orderId: id });
      }
      return order;
    });
    if (paid) {
      paidAmount.record(amountTotal, { currency: paid.currency });
    }
    if (paid?.couponId) {
      await deleteStripeCoupon(paid.couponId);
    }
    const order = await findOwnOrder(organizationId, { id, stripeSessionId });
    if (!order) {
      return new OrderNotFound();
    }
    if (order.status === "PENDING" && order.totalAmount !== amountTotal) {
      log.error({ message: "Paid amount differs from the order total", id });
      if (
        !stripePaymentIntentId ||
        (await refundStripePayment(stripePaymentIntentId)) === "succeeded"
      ) {
        await this.cancelPending(stripeSessionId, id, organizationId);
      }
      return new PaymentAmountMismatch();
    }
    return order;
  },

  async cancelPending(stripeSessionId: string, id: string, known?: string) {
    const organizationId = known ?? (await orderTenant(id));
    if (!organizationId) {
      return;
    }
    const { restocked, couponId } = await withTenant(
      organizationId,
      async (tx) => {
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
            codeId: orderTable.discountCodeId,
          });
        if (!cancelled) {
          return { restocked: {}, couponId: null };
        }
        await lockOrderStock(tx, id);
        await moveUses(tx, cancelled.codeId, -1);
        const released = await moveStock(
          tx,
          await orderStock(tx, [id]),
          "release",
          organizationId,
        );
        return { restocked: released, couponId: cancelled.couponId };
      },
    );
    await purge(organizationId, restocked);
    if (couponId) {
      await deleteStripeCoupon(couponId);
    }
  },

  async get({
    skip = 0,
    take = 25,
    sortBy = "createdAt",
    sortDir = "desc",
    organizationId,
    ...filters
  }: OrderModel.getQuery & OrderScope) {
    const direction = sortDir === "asc" ? asc : desc;
    return await withTenant(
      organizationId,
      async (tx) => {
        const ids = await tx
          .select({ id: orderTable.id })
          .from(orderTable)
          .where(listFilter(filters))
          .orderBy(direction(orderTable[sortBy]), direction(orderTable.id))
          .offset(skip)
          .limit(take);
        const found = await tx.query.order.findMany({
          where: { id: { in: ids.map(({ id }) => id) } },
          ...findOptions,
        });
        const byId = new Map(found.map((order) => [order.id, order]));
        return ids.flatMap(({ id }) => byId.get(id) ?? []);
      },
      SNAPSHOT,
    );
  },

  async facets({
    organizationId,
    q,
    userId,
    inventoryId,
    discountId,
    ...filters
  }: OrderModel.facetsQuery & { organizationId: string }) {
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
      sql<number>`coalesce(sum(${totalAmount}) filter (where ${where}), 0)`.mapWith(
        Number,
      );
    const searched = listFilter({ q, userId, inventoryId, discountId });
    const days = OrderModel.REVENUE_DAYS["30d"];
    const recent = gte(createdAt, sinceShopDay(days - 1));
    const previous = and(
      gte(createdAt, sinceShopDay(2 * days - 1)),
      lt(createdAt, sinceShopDay(days - 1)),
    );
    const [[row], byCurrency] = await withTenant(
      organizationId,
      (tx) =>
        Promise.all([
          tx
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
              paidOrders: counted(and(paidStatus, recent)),
              toFulfil: counted(is("PAID")),
              oldestToFulfil:
                sql<Date | null>`min(${createdAt}) filter (where ${is("PAID")})`.mapWith(
                  createdAt,
                ),
              toShip: counted(is("FULFILLED"), ships("PENDING")),
              toShipInPeriod: counted(
                is("FULFILLED"),
                ships("PENDING"),
                period,
              ),
              inTransit: counted(is("FULFILLED"), ships("SHIPPED")),
            })
            .from(orderTable)
            .where(searched),
          tx
            .select({
              currency: orderTable.currency,
              recent: summed(recent),
              recentOrders: counted(recent),
              previous: summed(previous),
              previousOrders: counted(previous),
            })
            .from(orderTable)
            .where(
              and(
                searched,
                paidStatus,
                gte(createdAt, sinceShopDay(2 * days - 1)),
              ),
            )
            .groupBy(orderTable.currency),
        ]),
      SNAPSHOT,
    );
    const sold = (
      amount: "recent" | "previous",
      orders: "recentOrders" | "previousOrders",
    ) =>
      largestFirst(
        byCurrency.flatMap((sums) =>
          sums[orders]
            ? [
                {
                  currency: sums.currency,
                  amount: sums[amount],
                  orders: sums[orders],
                },
              ]
            : [],
        ),
      );
    return {
      ...(row as NonNullable<typeof row>),
      revenue: sold("recent", "recentOrders"),
      previousRevenue: sold("previous", "previousOrders"),
    };
  },

  async revenue({
    organizationId,
    period,
  }: OrderModel.revenueQuery & { organizationId: string }) {
    const { createdAt, id, totalAmount } = orderTable;
    const days = OrderModel.REVENUE_DAYS[period];
    const since = and(paidStatus, gte(createdAt, sinceShopDay(2 * days - 1)));
    const rows = await withTenant(
      organizationId,
      (tx) =>
        tx
          .select({
            currency: sql<OrderModel.orderResult["currency"]>`sold.currency`,
            date: sql`day::date::text`.mapWith((day) => new Date(String(day))),
            revenue: sql<number>`coalesce(sum(${totalAmount}), 0)`.mapWith(
              Number,
            ),
            orders: count(id),
          })
          .from(
            sql`generate_series(${shopDay(2 * days - 1)}::timestamp, ${shopToday}::timestamp, interval '1 day') as day
              cross join (${tx
                .select({ currency: storeTable.currency })
                .from(storeTable)
                .union(
                  tx
                    .select({ currency: orderTable.currency })
                    .from(orderTable)
                    .where(paidStatus),
                )}) as sold`,
          )
          .leftJoin(
            orderTable,
            and(
              since,
              sql`${orderTable.currency} = sold.currency`,
              sql`(${createdAt} at time zone ${zone})::date = day::date`,
            ),
          )
          .groupBy(sql`sold.currency`, sql`day`)
          .orderBy(sql`sold.currency`, sql`day`),
      SNAPSHOT,
    );
    const byCurrency = Map.groupBy(rows, ({ currency }) => currency);
    return {
      currencies: largestFirst(
        [...byCurrency].map(([currency, daily]) => {
          const shown = daily
            .slice(days)
            .map(({ date, revenue, orders }) => ({ date, revenue, orders }));
          return {
            currency,
            amount: shown.reduce((sum, { revenue }) => sum + revenue, 0),
            days: shown,
            previousRevenue: daily
              .slice(0, days)
              .reduce((sum, { revenue }) => sum + revenue, 0),
          };
        }),
      ).map(({ amount, ...series }) => series),
    };
  },

  async getById({
    id,
    organizationId,
    storeId,
    userId,
  }: uuidGuard & OrderScope) {
    return (
      (await findOwnOrder(organizationId, {
        id,
        ...(storeId && { storeId }),
        ...(userId && { userId }),
      })) ?? new OrderNotFound()
    );
  },

  async updateStatus({
    id,
    organizationId,
    status: orderStatus,
  }: OrderModel.updateStatusBody & uuidGuard & { organizationId: string }) {
    const current = await findOwnOrder(organizationId, { id });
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
      await this.cancelPending(current.stripeSessionId, id, organizationId);
      return (
        (await findOwnOrder(organizationId, { id })) ?? new OrderNotFound()
      );
    }
    if (orderStatus === "REFUNDED") {
      const { stripePaymentIntentId } = current;
      if (!stripePaymentIntentId) {
        return new NoPaymentToRefund();
      }
      const refund = await refundStripePayment(stripePaymentIntentId);
      if (refund === "succeeded") {
        return await this.handleOrderRefunded(
          stripePaymentIntentId,
          organizationId,
        );
      }
      return refund === "pending" || refund === "requires_action"
        ? new RefundPending()
        : new RefundFailed();
    }
    const fulfilled = await withTenant(organizationId, async (tx) => {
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
      return await moveStock(
        tx,
        await orderStock(tx, [id]),
        "fulfil",
        organizationId,
      );
    });
    if (fulfilled instanceof Error) {
      return fulfilled;
    }
    return (await findOwnOrder(organizationId, { id })) ?? new OrderNotFound();
  },

  async handleOrderRefunded(stripePaymentIntentId: string, known?: string) {
    const organizationId =
      known ?? (await paymentTenant(stripePaymentIntentId));
    if (!organizationId) {
      return new OrderNotFound();
    }
    const { moved, ...restocked } = await withTenant(
      organizationId,
      async (tx) => {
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
            shippingStatus: orderTable.shippingStatus,
            from: rowColumn("old", orderTable.status),
          });
        const change =
          refunded && refundStockChange(refunded.from, refunded.shippingStatus);
        if (!(refunded && change)) {
          return { moved: Boolean(refunded) };
        }
        await lockOrderStock(tx, refunded.id);
        return {
          moved: true,
          ...(await moveStock(
            tx,
            await orderStock(tx, [refunded.id]),
            change,
            organizationId,
          )),
        };
      },
    );
    if (moved) {
      refundedOrders.add(1);
    }
    await purge(organizationId, restocked);
    return (
      (await withTenant(
        organizationId,
        async (tx) =>
          await tx.query.order.findFirst({
            where: { stripePaymentIntentId },
            ...this.findOptions,
          }),
        SNAPSHOT,
      )) ?? new OrderNotFound()
    );
  },

  async updateShipping({
    id,
    organizationId,
    ...shipping
  }: OrderModel.updateShippingBody & uuidGuard & { organizationId: string }) {
    const shipped = shipping.shippingStatus === "SHIPPED";
    const from = shipped ? "PENDING" : "SHIPPED";
    const [updated] = await withTenant(organizationId, (tx) =>
      tx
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
        .returning({ id: orderTable.id }),
    );
    const order = await findOwnOrder(organizationId, { id });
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
