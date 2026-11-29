import type { Purge } from "@spice-world/server/lib/cdn";
import { purge, purgeOnSuccess } from "@spice-world/server/lib/cdn";
import { db } from "@spice-world/server/lib/db";
import { env } from "@spice-world/server/lib/env";
import { and, asc, EmptyFilter, eq, inArray, lt, sql } from "drizzle-orm";
import { status } from "elysia";
import { log } from "evlog";
import { Resend } from "resend";

import {
  attributeValueTable,
  attributeValueToProductVariantTable,
  inventoryTable,
  orderItemInventoryTable,
  orderItemTable,
  orderTable,
  productTable,
  productVariantTable,
  variantInventoryTable,
} from "../../../drizzle/schema";
import { InsufficientStock } from "../products/errors";
import { MAX_PRICE } from "../products/model";
import { available, refreshMoved } from "../products/service";
import type { uuidGuard } from "../shared";
import {
  InvalidStatusTransition,
  OrderAlreadyPaid,
  OrderAmountTooLarge,
  OrderNotFound,
  OrderRequiresRefund,
  OrderStatusChanged,
  PriceChanged,
  StripeUnavailable,
  VariantNotAvailable,
} from "./errors";
import type * as OrderModel from "./model";
import {
  checkoutSession,
  closeStripeCheckout,
  createStripeCheckout,
} from "./stripe";

const resend = env.RESEND_API_KEY ? new Resend(env.RESEND_API_KEY) : null;
const CHECKOUT_HOLD_MS = 35 * 60 * 1000;
const STALE_BATCH = 20;

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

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
      items: { orderBy: { id: "asc" as const } },
    },
  },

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
    if (quote instanceof InsufficientStock && (await this.reconcileExpired())) {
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
    return stale.length;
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
      .set({ status: "PAID", stripePaymentIntentId })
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
        .set({ status: "CANCELLED" })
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
    page,
    limit,
    status: orderStatus,
    userId,
  }: OrderModel.getQuery & { userId?: string }) {
    const [items, total] = await Promise.all([
      db.query.order.findMany({
        where: {
          userId: userId ?? EmptyFilter,
          status: orderStatus ?? EmptyFilter,
        },
        orderBy: { createdAt: "desc", id: "desc" },
        offset: (page - 1) * limit,
        limit,
        ...this.findOptions,
      }),
      db.$count(
        orderTable,
        and(
          userId ? eq(orderTable.userId, userId) : undefined,
          orderStatus && eq(orderTable.status, orderStatus),
        ),
      ),
    ]);

    return { items, total, page, limit };
  },

  async getById(query: uuidGuard & { userId?: string }) {
    return (await find(query)) ?? new OrderNotFound();
  },

  async updateStatus({ id, ...body }: OrderModel.updateStatusBody & uuidGuard) {
    const { status: orderStatus } = body;
    const trackingNumber =
      "trackingNumber" in body ? body.trackingNumber : undefined;
    const current = await find({ id });
    if (!current) {
      return new OrderNotFound();
    }
    const refused = transitionError(current.status, orderStatus);
    if (refused) {
      return refused;
    }
    if (current.status === "PENDING") {
      if (!(await closeStripeCheckout(current.stripeSessionId))) {
        return new OrderAlreadyPaid();
      }
      await this.cancelPending(current.stripeSessionId, id);
    } else {
      const change = paidStockChange(current.status, orderStatus);
      const moved = await db.transaction(async (tx) => {
        const [updated] = await tx
          .update(orderTable)
          .set({
            status: orderStatus,
            ...(trackingNumber && {
              trackingNumber,
              shippingStatus: "SHIPPED",
            }),
          })
          .where(
            and(eq(orderTable.id, id), eq(orderTable.status, current.status)),
          )
          .returning({ id: orderTable.id });
        if (!updated) {
          return new OrderStatusChanged();
        }
        if (!change) {
          return {};
        }
        await lockOrderStock(tx, id);
        return await moveStock(tx, id, change);
      });
      if (moved instanceof Error) {
        return moved;
      }
      await purge(moved);
    }
    const order = await find({ id });
    if (!order) {
      return new OrderNotFound();
    }

    // Send email as post-commit side effect (after DB update succeeds)
    if (trackingNumber && resend) {
      await resend.emails.send({
        from: "Spice World <orders@spiceworld.com>",
        to: order.user.email as string,
        subject: `Votre commande #${id.slice(0, 8)} a été expédiée`,
        html: `<p>Bonne nouvelle ! Votre commande a été expédiée.</p><p>Numéro de suivi : ${trackingNumber}</p>`,
      });
    }

    return order;
  },
};

type CartLine = Omit<typeof orderItemTable.$inferInsert, "id" | "orderId"> & {
  currency: (typeof productVariantTable.$inferSelect)["currency"];
  stock: { inventoryId: string; usage: number }[];
};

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
      currency: productVariantTable.currency,
      productId: productTable.id,
      productName: productTable.name,
      productStatus: productTable.status,
    })
    .from(productVariantTable)
    .innerJoin(productTable, eq(productTable.id, productVariantTable.productId))
    .where(inArray(productVariantTable.id, variantIds));

const readStock = (tx: Tx | typeof db, variantIds: string[]) =>
  tx
    .select({
      variantId: variantInventoryTable.variantId,
      inventoryId: variantInventoryTable.inventoryId,
      usage: variantInventoryTable.usage,
      left: available.mapWith(Number),
    })
    .from(variantInventoryTable)
    .innerJoin(
      inventoryTable,
      eq(inventoryTable.id, variantInventoryTable.inventoryId),
    )
    .where(inArray(variantInventoryTable.variantId, variantIds));

function priceCart(
  items: OrderModel.checkoutBody["items"],
  rows: Awaited<ReturnType<typeof readCart>>,
  links: Awaited<ReturnType<typeof readStock>>,
  lockedIds?: Set<string>,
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
    for (const { inventoryId, usage, left } of stock) {
      const needed = (demand.get(inventoryId) ?? 0) + quantity * usage;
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
      stock: stock.map(({ inventoryId, usage }) => ({ inventoryId, usage })),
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
  if (subtotalAmount + shippingAmount > MAX_PRICE) {
    return new OrderAmountTooLarge();
  }
  return { lines, subtotalAmount, shippingAmount };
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

const NEXT_STATUSES: Record<OrderModel.OrderStatus, OrderModel.OrderStatus[]> =
  {
    PENDING: ["CANCELLED"],
    PAID: ["FULFILLED", "REFUNDED"],
    FULFILLED: ["FULFILLED", "REFUNDED"],
    CANCELLED: [],
    REFUNDED: [],
  };

function paidStockChange(
  from: OrderModel.OrderStatus,
  to: OrderModel.OrderStatus,
) {
  if (from !== "PAID") {
    return;
  }
  if (to === "FULFILLED") {
    return "fulfil";
  }
  if (to === "REFUNDED") {
    return "release";
  }
}

function transitionError(
  from: OrderModel.OrderStatus,
  to: OrderModel.OrderStatus,
) {
  if (NEXT_STATUSES[from].includes(to)) {
    return;
  }
  return to === "CANCELLED" && (from === "PAID" || from === "FULFILLED")
    ? new OrderRequiresRefund()
    : new InvalidStatusTransition(`A ${from} order cannot become ${to}`);
}

const STOCK_CHANGES = {
  reserve: { onHand: 0, reserved: 1 },
  release: { onHand: 0, reserved: -1 },
  fulfil: { onHand: -1, reserved: -1 },
} as const;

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
        sql`sum(${orderItemTable.quantity} * ${orderItemInventoryTable.usage})`.as(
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
