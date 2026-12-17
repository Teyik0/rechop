import type { Choice } from "@anomaly/tear/mbt";

import { testDb } from "../tear/harness";
import { installStubs } from "../tear/stubs";

const { treaty } = await import("@elysia/eden");
const { ordersRouter } = await import("@rechop/server/modules/orders");
const mbt = await import("@anomaly/tear/mbt");
const { choice, expect, host, test } = mbt;
const assert: typeof mbt.assert = mbt.assert;
const {
  createSessionCookie,
  createShopper,
  createTestVariant,
  mockStripe,
  shippingAddress,
  LOCALE,
} = await import("../utils/helper");
const { stripeClient } = await import("@rechop/server/lib/stripe");
const authPlugin = await import("@rechop/server/plugins/auth.plugin");
const {
  levelDrift,
  reservedDrift,
  orderNumberDrift,
  orderDiscountDrift,
  listingDrift,
} = await import("../utils/drift");

const PRICE = 1000;
const SHIPPING = 500;
const TOTAL = PRICE + SHIPPING;
const INITIAL_STOCK = 100;
const QUANTITY = 1;
const FIRST_ORDER_NUMBER = 1001;

let webhookRequest = 0;
const webhookIp = () => {
  const current = webhookRequest;
  webhookRequest += 1;
  return `198.51.${Math.floor(current / 254) % 256}.${(current % 254) + 1}`;
};

await mockStripe();
const shopper = await createShopper(testDb);
const admin = treaty(ordersRouter, {
  headers: { cookie: await createSessionCookie(testDb) },
});

type Act =
  | { op: "checkout" }
  | { op: "paid"; orderId: string }
  | {
      op: "transition";
      orderId: string;
      status: "FULFILLED" | "CANCELLED" | "REFUNDED";
    };

interface Reply {
  code: string | null;
  status: number;
}

interface OrderSnap {
  closedAt: boolean;
  fulfilledAt: boolean;
  id: string;
  number: number;
  paidAt: boolean;
  shippingAmount: number;
  shippingStatus: string;
  status: string;
  subtotalAmount: number;
  totalAmount: number;
  viewNumber: number;
  viewStatus: string;
  viewTotalAmount: number;
}

interface ListedOrder {
  id: string;
  number: number;
  status: string;
}

interface Snap {
  drifts: {
    level: number;
    reserved: number;
    orderNumber: number;
    orderDiscount: number;
    listing: number;
  };
  listed: ListedOrder[];
  orders: OrderSnap[];
  stock: { onHand: number; reserved: number };
}

interface Trial {
  orderIds: string[];
  variantId: string;
}

const shop = host<Trial, Act, Reply, Snap>({
  open: async () => {
    installStubs();
    const variant = await createTestVariant(testDb, {
      price: PRICE,
      stock: INITIAL_STOCK,
    });
    return { variantId: variant.id, orderIds: [] };
  },
  act: async (trial, a) => {
    if (a.op === "checkout") {
      const { data, status } = await shopper.orders.checkout.post({
        items: [{ variantId: trial.variantId, quantity: QUANTITY }],
        shippingAddress,
        locale: LOCALE,
      });
      if (data?.order) {
        trial.orderIds.push(data.order.id);
      }
      return { status: Number(status), code: null };
    }
    if (a.op === "paid") {
      const order = await testDb.db.query.order.findFirst({
        where: { id: a.orderId },
      });
      if (!order) {
        return { status: 0, code: "ORDER_NOT_FOUND" };
      }
      const payload = JSON.stringify({
        id: `evt_${order.id}`,
        object: "event",
        type: "checkout.session.completed",
        data: {
          object: {
            mode: "payment",
            id: order.stripeSessionId,
            metadata: { orderId: order.id },
            payment_status: "paid",
            payment_intent: `pi_${order.id}`,
            amount_total: order.totalAmount,
          },
        },
      });
      const response = await authPlugin.auth.handler(
        new Request("http://localhost:3000/api/auth/stripe/webhook", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-forwarded-for": webhookIp(),
            "stripe-signature":
              await stripeClient.webhooks.generateTestHeaderStringAsync({
                payload,
                secret: Bun.env.STRIPE_WEBHOOK_SECRET as string,
              }),
          },
          body: payload,
        }),
      );
      return { status: response.status, code: null };
    }
    const { error, status } = await admin
      .orders({ id: a.orderId })
      .status.patch({ status: a.status });
    const code =
      error && typeof error === "object" && "value" in error
        ? ((error.value as { code?: string } | null)?.code ?? null)
        : null;
    return { status: Number(status), code };
  },
  observe: async (trial) => {
    const ids = [...trial.orderIds];
    const rows =
      ids.length > 0
        ? await testDb.db.query.order.findMany({
            where: { id: { in: ids } },
          })
        : [];
    const rowsById = new Map(rows.map((row) => [row.id, row]));
    const orders = await Promise.all(
      ids.map(async (id): Promise<OrderSnap> => {
        const row = rowsById.get(id);
        const { data: view, error: viewError } = await admin
          .orders({ id })
          .get();
        return {
          id,
          number: row?.number ?? -1,
          status: row?.status ?? "MISSING",
          viewStatus: viewError ? "MISSING" : (view?.status ?? "MISSING"),
          viewNumber: view?.number ?? -1,
          viewTotalAmount: view?.totalAmount ?? -1,
          subtotalAmount: row?.subtotalAmount ?? -1,
          shippingAmount: row?.shippingAmount ?? -1,
          totalAmount: row?.totalAmount ?? -1,
          paidAt: Boolean(row?.paidAt),
          fulfilledAt: Boolean(row?.fulfilledAt),
          closedAt: Boolean(row?.closedAt),
          shippingStatus: row?.shippingStatus ?? "MISSING",
        };
      }),
    );
    const { data: list, error: listError } = await admin.orders.get({
      query: { take: 100 },
    });
    const listedRows = listError || !list ? [] : list;
    const listed: ListedOrder[] = ids.map((id) => {
      const found = listedRows.find((entry) => entry.id === id);
      return {
        id,
        number: found?.number ?? -1,
        status: found?.status ?? "MISSING",
      };
    });
    const [link] = await testDb.db.query.variantInventory.findMany({
      where: { variantId: trial.variantId },
      with: { inventory: { columns: { onHand: true, reserved: true } } },
    });
    if (!link) {
      throw new Error("variant without inventory");
    }
    const [level, reserved, orderNumber, orderDiscount, listing] =
      await Promise.all([
        levelDrift(testDb),
        reservedDrift(testDb),
        orderNumberDrift(testDb),
        orderDiscountDrift(testDb),
        listingDrift(testDb),
      ]);
    return {
      stock: {
        onHand: link.inventory.onHand,
        reserved: link.inventory.reserved,
      },
      orders,
      listed,
      drifts: {
        level: level.length,
        reserved: reserved.length,
        orderNumber: orderNumber.length,
        orderDiscount: orderDiscount.length,
        listing: listing.length,
      },
    };
  },
  close: () => {},
});

export default test<Act, {}, { shop: typeof shop }>({
  id: "fulfil-refund-races",
  maxSteps: 16,
  concurrency: 2,
  hosts: { shop },
  state: () => ({}),
  choices(w): Choice<Act>[] {
    const s = w.snapshots.shop;
    const acts: Choice<Act>[] = [choice<Act>({ op: "checkout" }, 1)];
    for (const order of s.orders) {
      if (order.status === "PENDING") {
        acts.push(
          choice<Act>(
            { op: "transition", orderId: order.id, status: "CANCELLED" },
            1,
          ),
          choice<Act>({ op: "paid", orderId: order.id }, 1),
          choice<Act>({ op: "paid", orderId: order.id }, 1),
        );
      } else if (order.status === "PAID") {
        acts.push(
          choice<Act>(
            { op: "transition", orderId: order.id, status: "FULFILLED" },
            1,
          ),
          choice<Act>(
            { op: "transition", orderId: order.id, status: "FULFILLED" },
            1,
          ),
          choice<Act>(
            { op: "transition", orderId: order.id, status: "REFUNDED" },
            1,
          ),
          choice<Act>(
            { op: "transition", orderId: order.id, status: "REFUNDED" },
            1,
          ),
        );
      } else if (order.status === "FULFILLED") {
        acts.push(
          choice<Act>(
            { op: "transition", orderId: order.id, status: "REFUNDED" },
            1,
          ),
          choice<Act>(
            { op: "transition", orderId: order.id, status: "REFUNDED" },
            1,
          ),
        );
      }
    }
    return acts;
  },
  act(w, a) {
    w.hosts.shop.send(a);
  },
  reply(_w, sent, raw) {
    const action = sent.action as Act;
    const reply = raw as Reply;
    if (action.op === "checkout") {
      assert(
        reply.status === 201,
        "checkout-created",
        `checkout returned ${reply.status}`,
      );
      return;
    }
    if (action.op === "paid") {
      assert(
        reply.status === 200,
        "webhook-paid-ok",
        `webhook returned ${reply.status}`,
      );
      return;
    }
    if (reply.status === 200) {
      return;
    }
    assert(
      reply.status === 409,
      "transition-conflict-or-ok",
      `transition ${action.status} returned ${reply.status}`,
    );
    assert(
      reply.code === "INVALID_STATUS_TRANSITION" ||
        reply.code === "ORDER_STATUS_CHANGED" ||
        reply.code === "ORDER_REQUIRES_REFUND",
      "transition-conflict-code",
      `transition ${action.status} conflict code ${String(reply.code)}`,
    );
  },
  check(w) {
    const s = w.snapshots.shop;
    const orders = s.orders;

    assert(s.stock.reserved >= 0, "reserved-non-negative");
    assert(s.stock.onHand >= 0, "on-hand-non-negative");
    assert(s.stock.onHand >= s.stock.reserved, "reserved-within-on-hand");
    assert(s.stock.onHand <= INITIAL_STOCK, "on-hand-never-above-initial");

    const open = orders.filter(
      (order) => order.status === "PENDING" || order.status === "PAID",
    ).length;
    assert(
      s.stock.reserved === open * QUANTITY,
      "reserved-matches-open-orders",
      `reserved ${s.stock.reserved} vs open ${open}`,
    );

    const fulfilledNow = orders.filter(
      (order) => order.status === "FULFILLED" && order.fulfilledAt,
    ).length;
    const expectedOnHand = INITIAL_STOCK - fulfilledNow * QUANTITY;
    assert(
      s.stock.onHand === expectedOnHand,
      "on-hand-matches-fulfilled-orders",
      `onHand ${s.stock.onHand} vs expected ${expectedOnHand}`,
    );

    expect(s.drifts, "drifts-empty").toEqual({
      level: 0,
      reserved: 0,
      orderNumber: 0,
      orderDiscount: 0,
      listing: 0,
    });

    for (const order of orders) {
      assert(order.status !== "MISSING", "order-row-present", order.id);
      assert(
        order.status === "PENDING" ||
          order.status === "PAID" ||
          order.status === "FULFILLED" ||
          order.status === "CANCELLED" ||
          order.status === "REFUNDED",
        "order-status-known",
        order.status,
      );
      assert(
        order.viewStatus === order.status,
        "order-get-status",
        `${order.viewStatus} vs ${order.status}`,
      );
      assert(
        order.viewNumber === order.number,
        "order-get-number",
        `${order.viewNumber} vs ${order.number}`,
      );
      assert(
        order.viewTotalAmount === order.totalAmount,
        "order-get-total",
        `${order.viewTotalAmount} vs ${order.totalAmount}`,
      );
      assert(
        order.shippingStatus === "PENDING",
        "shipping-untouched",
        order.shippingStatus,
      );
      assert(
        order.subtotalAmount === PRICE,
        "order-subtotal",
        `${order.subtotalAmount}`,
      );
      assert(
        order.shippingAmount === SHIPPING,
        "order-shipping",
        `${order.shippingAmount}`,
      );
      assert(
        order.totalAmount === TOTAL,
        "order-total",
        `${order.totalAmount}`,
      );

      const closed =
        order.status === "CANCELLED" || order.status === "REFUNDED";
      assert(
        order.closedAt === closed,
        "closed-at-matches-status",
        `${order.status} closedAt=${order.closedAt}`,
      );
      const paid =
        order.status === "PAID" ||
        order.status === "FULFILLED" ||
        order.status === "REFUNDED";
      assert(
        order.paidAt === paid,
        "paid-at-matches-status",
        `${order.status} paidAt=${order.paidAt}`,
      );
      assert(
        !order.fulfilledAt ||
          order.status === "FULFILLED" ||
          order.status === "REFUNDED",
        "fulfilled-at-matches-status",
        `${order.status} fulfilledAt=${order.fulfilledAt}`,
      );
    }

    const numbers = orders.map((order) => order.number);
    assert(
      new Set(numbers).size === numbers.length,
      "order-numbers-unique",
      `numbers ${numbers.join(",")}`,
    );
    const sorted = numbers.toSorted((a, b) => a - b);
    for (let i = 0; i < sorted.length; i += 1) {
      const number = sorted[i] as number;
      assert(
        number >= FIRST_ORDER_NUMBER,
        "order-number-in-range",
        `${number}`,
      );
      if (i > 0) {
        const previous = sorted[i - 1] as number;
        assert(
          number === previous + 1,
          "order-numbers-contiguous",
          `${previous} -> ${number}`,
        );
      }
    }

    assert(
      s.listed.length === orders.length,
      "route-list-count",
      `listed ${s.listed.length} vs orders ${orders.length}`,
    );
    for (const entry of s.listed) {
      const order = orders.find((candidate) => candidate.id === entry.id);
      assert(order !== undefined, "route-list-order-known", entry.id);
      assert(
        order?.number === entry.number,
        "route-list-number",
        `${entry.number} vs ${order?.number}`,
      );
      assert(
        order?.status === entry.status,
        "route-list-status",
        `${entry.status} vs ${order?.status}`,
      );
    }
  },
});
