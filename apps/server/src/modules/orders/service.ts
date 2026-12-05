import type { Purge } from "@spice-world/server/lib/cdn";
import { purge, purgeOnSuccess } from "@spice-world/server/lib/cdn";
import { catchConstraints, db, rowColumn } from "@spice-world/server/lib/db";
import { env } from "@spice-world/server/lib/env";
import type { SQL } from "drizzle-orm";
import {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  gte,
  ilike,
  inArray,
  lt,
  or,
  sql,
} from "drizzle-orm";
import { status } from "elysia";
import { log } from "evlog";
import { Resend } from "resend";

import {
  discountCodeTable,
  discountTable,
  imageTable,
  inventoryTable,
  orderItemInventoryTable,
  orderItemTable,
  orderTable,
  productTable,
  productVariantTable,
  userTable,
  variantInventoryTable,
} from "../../../drizzle/schema";
import {
  DiscountExhausted,
  DiscountHeld,
  DiscountNotApplicable,
} from "../discounts/errors";
import { limitAttempts, readDiscount } from "../discounts/service";
import { InsufficientStock } from "../products/errors";
import { MAX_PRICE } from "../products/model";
import { available, refreshMoved, variantLabel } from "../products/service";
import type { uuidGuard } from "../shared";
import { likePattern } from "../shared";
import {
  InvalidShippingTransition,
  InvalidStatusTransition,
  NoPaymentToRefund,
  OrderAlreadyPaid,
  OrderAmountTooLarge,
  OrderNotFound,
  OrderRequiresRefund,
  OrderStatusChanged,
  PaymentAmountMismatch,
  PaymentAmountMissing,
  PriceChanged,
  RefundFailed,
  RefundPending,
  StripeUnavailable,
  VariantNotAvailable,
} from "./errors";
import * as OrderModel from "./model";
import {
  checkoutSession,
  closeStripeCheckout,
  createStripeCheckout,
  deleteStripeCoupon,
  refundStripePayment,
} from "./stripe";

const resend = env.RESEND_API_KEY ? new Resend(env.RESEND_API_KEY) : null;
const CHECKOUT_HOLD_MS = 35 * 60 * 1000;
const HOLD_REPLACEABLE_AFTER = "30 seconds";
export const STALE_BATCH = 20;
const CARD_MINIMUM = 50;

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
    columns: { stripeCouponId: false as const },
    with: {
      user: {
        columns: {
          id: true as const,
          name: true as const,
          email: true as const,
        },
      },
      items: {
        extras: {
          productSlug: (item: typeof orderItemTable) =>
            sql<string | null>`${db
              .select({ slug: productTable.slug })
              .from(productTable)
              .where(eq(productTable.id, item.productId))
              .limit(1)}`,
          productImage: (item: typeof orderItemTable) =>
            sql<string | null>`${db
              .select({ urlThumb: imageTable.urlThumb })
              .from(imageTable)
              .where(eq(imageTable.productId, item.productId))
              .orderBy(imageTable.position)
              .limit(1)}`,
        },
        orderBy: { id: "asc" as const },
      },
    },
  },

  async createCheckout({
    userId,
    ip,
    items,
    shippingAddress,
    discountCode,
  }: OrderModel.checkoutBody & { userId: string; ip?: string | null }) {
    const variantIds = items.map(({ variantId }) => variantId);
    const readCode = async (tx: Tx | typeof db, lock = false) =>
      discountCode
        ? await readDiscount(
            tx,
            { code: discountCode, userId, variantIds },
            lock,
          )
        : undefined;
    const quoteCart = async () => {
      const discount = await readCode(db);
      if (discount instanceof Error) {
        return discount;
      }
      return priceCart(
        items,
        await readCart(db, variantIds),
        await readStock(db, variantIds),
        undefined,
        discount,
      );
    };
    if (discountCode) {
      const limited = await limitAttempts(userId, ip);
      if (limited) {
        return limited;
      }
      await this.releaseHolds(userId, discountCode);
    }
    let quote = await quoteCart();
    if (
      quote instanceof InsufficientStock ||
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
    const orderId = Bun.randomUUIDv7();
    const expiresAt = new Date(Date.now() + CHECKOUT_HOLD_MS);
    const checkout = await createStripeCheckout({
      items: stripeItems(quote),
      metadata: { orderId },
      expiresAt,
      discount:
        discountCode && quote.discountAmount
          ? { code: discountCode, amount: quote.discountAmount }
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
        db.transaction(async (tx) => {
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
          const discount = await readCode(tx, true);
          if (discount instanceof Error) {
            return discount;
          }
          const cart = priceCart(
            items,
            await readCart(tx, variantIds),
            await readStock(tx, variantIds),
            new Set(locked.map(({ id }) => id)),
            discount,
          );
          if (cart instanceof Error) {
            return cart;
          }
          if (
            cart.totalAmount !== quote.totalAmount ||
            cart.discountAmount !== quote.discountAmount ||
            cart.lines.some(
              (line, i) =>
                line.unitPrice !== quote.lines[i]?.unitPrice ||
                line.discountAmount !== quote.lines[i]?.discountAmount,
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
            discountAmount: cart.discountAmount,
            discountCodeId: discount?.codeId,
            discountCode: discount?.code,
            stripeCouponId: checkout.couponId,
            totalAmount: cart.totalAmount,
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

  async releaseHolds(userId: string, discountCode: string) {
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
          inArray(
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
          ),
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
    const [paid] = await db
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
      .returning({ couponId: orderTable.stripeCouponId });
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
    const { restocked, couponId } = await db.transaction(async (tx) => {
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
        .returning({ couponId: orderTable.stripeCouponId });
      if (!cancelled) {
        return { restocked: {}, couponId: null };
      }
      await lockOrderStock(tx, id);
      const released = await moveStock(tx, id, "release");
      await moveUses(tx, id, -1);
      return { restocked: released, couponId: cancelled.couponId };
    });
    await purge(restocked);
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

type CartLine = Omit<typeof orderItemTable.$inferInsert, "id" | "orderId"> & {
  currency: (typeof productVariantTable.$inferSelect)["currency"];
  stock: { inventoryId: string; quantityPerUnit: number }[];
};

export const readCart = (tx: Tx | typeof db, variantIds: string[]) =>
  tx
    .select({
      id: productVariantTable.id,
      sku: productVariantTable.sku,
      label: variantLabel,
      price: productVariantTable.price,
      currency: productVariantTable.currency,
      productId: productTable.id,
      productName: productTable.name,
      productStatus: productTable.status,
    })
    .from(productVariantTable)
    .innerJoin(productTable, eq(productTable.id, productVariantTable.productId))
    .where(inArray(productVariantTable.id, variantIds));

export const readStock = (tx: Tx | typeof db, variantIds: string[]) =>
  tx
    .select({
      variantId: variantInventoryTable.variantId,
      inventoryId: variantInventoryTable.inventoryId,
      quantityPerUnit: variantInventoryTable.quantityPerUnit,
      left: available.mapWith(Number),
    })
    .from(variantInventoryTable)
    .innerJoin(
      inventoryTable,
      eq(inventoryTable.id, variantInventoryTable.inventoryId),
    )
    .where(inArray(variantInventoryTable.variantId, variantIds));

type CartDiscount = Exclude<Awaited<ReturnType<typeof readDiscount>>, Error>;

function discountLines(
  lines: CartLine[],
  { kind, value, minSubtotal, eligible }: CartDiscount,
) {
  const targeted = lines.filter(({ variantId }) =>
    eligible.includes(variantId as string),
  );
  const base = targeted.reduce((sum, { totalPrice }) => sum + totalPrice, 0);
  if (!targeted.length) {
    return new DiscountNotApplicable(
      "No item of the cart is eligible for this code",
    );
  }
  if (base < minSubtotal) {
    return new DiscountNotApplicable(
      `This code needs ${minSubtotal} cents of eligible items`,
    );
  }
  const off =
    kind === "PERCENT"
      ? Math.floor((base * (value ?? 0)) / 100)
      : Math.min(kind === "AMOUNT" ? (value ?? 0) : 0, base);
  const upTo = (subtotal: number) =>
    base ? Number((BigInt(off) * BigInt(subtotal)) / BigInt(base)) : 0;
  let before = 0;
  return lines.map((line) => {
    if (!targeted.includes(line)) {
      return line;
    }
    const start = upTo(before);
    before += line.totalPrice;
    return { ...line, discountAmount: upTo(before) - start };
  });
}

export function priceCart(
  items: OrderModel.checkoutBody["items"],
  rows: Awaited<ReturnType<typeof readCart>>,
  links: Awaited<ReturnType<typeof readStock>>,
  lockedIds?: Set<string>,
  discount?: CartDiscount,
) {
  const byId = new Map(rows.map((row) => [row.id, row]));
  const stockOf = Map.groupBy(links, (link) => link.variantId);
  const demand = new Map<string, number>();
  const lines: CartLine[] = [];
  for (const { variantId, quantity } of items) {
    const variant = byId.get(variantId);
    const stock = stockOf.get(variantId) ?? [];
    if (
      variant?.productStatus !== "PUBLISHED" ||
      (lockedIds && stock.some((link) => !lockedIds.has(link.inventoryId)))
    ) {
      return new VariantNotAvailable(
        `Variant ${variantId} is not available for purchase`,
      );
    }
    for (const { inventoryId, quantityPerUnit, left } of stock) {
      const needed =
        (demand.get(inventoryId) ?? 0) + quantity * quantityPerUnit;
      if (left < needed) {
        return new InsufficientStock(
          `Insufficient stock for variant ${variantId}`,
        );
      }
      demand.set(inventoryId, needed);
    }
    lines.push({
      productId: variant.productId,
      productName: variant.productName,
      variantId,
      variantName: variant.label,
      variantSku: variant.sku,
      currency: variant.currency,
      stock: stock.map(({ inventoryId, quantityPerUnit }) => ({
        inventoryId,
        quantityPerUnit,
      })),
      unitPrice: variant.price,
      quantity,
      totalPrice: variant.price * quantity,
      discountAmount: 0,
    });
  }
  const priced = discount ? discountLines(lines, discount) : lines;
  if (priced instanceof Error) {
    return priced;
  }
  const total = (key: "totalPrice" | "discountAmount") =>
    priced.reduce((sum, line) => sum + (line[key] ?? 0), 0);
  const subtotalAmount = total("totalPrice");
  const discountAmount = total("discountAmount");
  const shipping = (amount: number) => (amount > 5000 ? 0 : 500);
  const shippingAmount =
    discount?.kind === "FREE_SHIPPING"
      ? 0
      : shipping(subtotalAmount - discountAmount);
  const totalAmount = subtotalAmount - discountAmount + shippingAmount;
  if (subtotalAmount + shippingAmount > MAX_PRICE) {
    return new OrderAmountTooLarge();
  }
  if (discount && totalAmount >= subtotalAmount + shipping(subtotalAmount)) {
    return new DiscountNotApplicable("This code takes nothing off this cart");
  }
  if (discount && totalAmount > 0 && totalAmount < CARD_MINIMUM) {
    return new DiscountNotApplicable(
      "This code brings the total under the 0.50 card payment minimum",
    );
  }
  return {
    lines: priced,
    subtotalAmount,
    discountAmount,
    shippingAmount,
    totalAmount,
  };
}

const stripeItems = ({
  lines,
  shippingAmount,
}: {
  lines: CartLine[];
  shippingAmount: number;
}) => [
  ...lines.map(({ productName, unitPrice, currency, quantity }) => ({
    name: productName,
    priceInCents: unitPrice,
    currency,
    quantity,
  })),
  ...(shippingAmount
    ? [
        {
          name: "Livraison",
          priceInCents: shippingAmount,
          currency: lines[0]?.currency ?? "EUR",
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

const ORDER_NUMBER = /^[1-9]\d{0,9}$/u;
const MAX_ORDER_NUMBER = 2_147_483_647;

const shippable = (order = orderTable) =>
  inArray(order.status, ["PAID", "FULFILLED"]);

const listConditions = (
  {
    userId,
    status: orderStatus,
    shipping,
    period,
    inventoryId,
    discountId,
    q,
  }: OrderModel.facetsQuery & { userId?: string },
  order = orderTable,
) => ({
  inventoryId: inventoryId
    ? inArray(
        order.id,
        db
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
        order.discountCodeId,
        db
          .select({ id: discountCodeTable.id })
          .from(discountCodeTable)
          .where(eq(discountCodeTable.discountId, discountId)),
      )
    : undefined,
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
        sql`${order.userId} = any(array(${db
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

const listFilter = (
  query: Parameters<typeof listConditions>[0],
  order = orderTable,
) => and(...Object.values(listConditions(query, order)));

const STOCK_CHANGES = {
  reserve: { onHand: 0, reserved: 1 },
  release: { onHand: 0, reserved: -1 },
  fulfil: { onHand: -1, reserved: -1 },
  return: { onHand: 1, reserved: 0 },
} as const;

const refundStockChange = (
  from: OrderModel.OrderStatus,
  shipping: OrderModel.ShippingStatus,
) => {
  if (from === "PAID") {
    return "release";
  }
  if (shipping === "PENDING") {
    return "return";
  }
};

async function lockOrderStock(tx: Tx, orderId: string) {
  await tx
    .select({ id: inventoryTable.id })
    .from(inventoryTable)
    .where(
      inArray(
        inventoryTable.id,
        tx
          .select({ id: orderItemInventoryTable.inventoryId })
          .from(orderItemInventoryTable)
          .innerJoin(
            orderItemTable,
            eq(orderItemTable.id, orderItemInventoryTable.orderItemId),
          )
          .where(eq(orderItemTable.orderId, orderId)),
      ),
    )
    .orderBy(asc(inventoryTable.id))
    .for("update");
}

async function moveUses(tx: Tx, orderId: string, delta: 1 | -1) {
  await tx
    .update(discountCodeTable)
    .set({ used: sql`${discountCodeTable.used} + ${delta}::int` })
    .where(
      inArray(
        discountCodeTable.id,
        tx
          .select({ id: orderTable.discountCodeId })
          .from(orderTable)
          .where(eq(orderTable.id, orderId)),
      ),
    );
}

async function moveStock(
  tx: Tx,
  orderId: string,
  change: keyof typeof STOCK_CHANGES,
) {
  const { onHand, reserved } = STOCK_CHANGES[change];
  const ordered = tx
    .select({
      inventoryId: orderItemInventoryTable.inventoryId,
      quantity:
        sql`sum(${orderItemTable.quantity} * ${orderItemInventoryTable.quantityPerUnit})`.as(
          "quantity",
        ),
    })
    .from(orderItemInventoryTable)
    .innerJoin(
      orderItemTable,
      eq(orderItemTable.id, orderItemInventoryTable.orderItemId),
    )
    .where(eq(orderItemTable.orderId, orderId))
    .groupBy(orderItemInventoryTable.inventoryId)
    .as("ordered");
  const moved = await tx
    .update(inventoryTable)
    .set({
      onHand: sql`${inventoryTable.onHand} + ${onHand}::int * ${ordered.quantity}`,
      reserved: sql`${inventoryTable.reserved} + ${reserved}::int * ${ordered.quantity}`,
    })
    .from(ordered)
    .where(eq(ordered.inventoryId, inventoryTable.id))
    .returning({
      id: inventoryTable.id,
      productId: inventoryTable.productId,
      lowStockAt: inventoryTable.lowStockAt,
      after: available.mapWith(Number),
      quantity: sql`${ordered.quantity}`.mapWith(Number),
    });
  const shift = onHand - reserved;
  if (!shift) {
    return {};
  }
  return await refreshMoved(
    tx,
    moved.map(({ quantity, ...move }) => ({
      ...move,
      before: move.after - shift * quantity,
    })),
  );
}
