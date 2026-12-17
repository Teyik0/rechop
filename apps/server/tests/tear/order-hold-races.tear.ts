import type { Choice } from "@anomaly/tear/mbt";

import { testDb } from "../tear/harness";
import { installStubs } from "../tear/stubs";

const { treaty } = await import("@elysia/eden");
const { ordersRouter } = await import("@rechop/server/modules/orders");
const authPlugin = await import("@rechop/server/plugins/auth.plugin");
const { stripeClient } = await import("@rechop/server/lib/stripe");
const mbt = await import("@anomaly/tear/mbt");
const { choice, host, test } = mbt;
const assert: typeof mbt.assert = mbt.assert;
const {
  createSessionCookie,
  createShopper,
  createTestVariant,
  mockStripe,
  shippingAddress,
  LOCALE,
} = await import("../utils/helper");
const { levelDrift, reservedDrift, listingDrift, orderNumberDrift } =
  await import("../utils/drift");

let webhookRequest = 0;
const webhookIp = () => {
  const current = webhookRequest;
  webhookRequest += 1;
  return `198.51.${Math.floor(current / 254) % 256}.${(current % 254) + 1}`;
};

const stripe = await mockStripe();
const shopperLastA = await createShopper(testDb);
const shopperLastB = await createShopper(testDb);
const shopperHold = await createShopper(testDb);
const shopperCancel = await createShopper(testDb);
const shopperPaid = await createShopper(testDb);
const admin = treaty(ordersRouter, {
  headers: { cookie: await createSessionCookie(testDb) },
});

interface OrderRef {
  id: string;
  stripeSessionId: string;
  totalAmount: number;
}

interface Attempt {
  code: string | null;
  status: number;
}

interface LastTrial {
  attempts: { shopper: "a" | "b"; status: number; code: string | null }[];
  order: OrderRef | null;
  started: number;
  variantId: string;
}

interface HoldTrial {
  cancel: Attempt[];
  checkout: Attempt | null;
  checkoutStarted: number;
  order: OrderRef | null;
  pay: number[];
  raceStarted: number;
  variantId: string;
}

interface CancelTrial {
  cancels: Attempt[];
  cancelsStarted: number;
  checkout: Attempt | null;
  order: OrderRef | null;
  variantId: string;
  webhooks: number[];
  webhooksStarted: number;
}

interface PaidTrial {
  checkout: Attempt | null;
  order: OrderRef | null;
  variantId: string;
  webhooks: number[];
  webhooksStarted: number;
}

interface Trial {
  cancel: CancelTrial;
  hold: HoldTrial;
  last: LastTrial;
  paid: PaidTrial;
  pendingStarted: number;
  variantIds: string[];
}

type Act =
  | { op: "checkoutLast" }
  | { op: "checkoutHold" }
  | { op: "raceHold" }
  | { op: "checkoutPending" }
  | { op: "cancelCancel" }
  | { op: "payPaid" }
  | { op: "payCancelled" };

interface Reply {
  status: number;
}

interface StockSnap {
  onHand: number;
  reserved: number;
  stock: number;
}

interface OrderSnap {
  id: string;
  status: string;
}

interface Snap {
  cancel: StockSnap & {
    checkout: Attempt | null;
    order: OrderSnap | null;
    cancels: Attempt[];
    webhooks: number[];
  };
  drifts: {
    level: number;
    reserved: number;
    listing: number;
    orderNumber: number;
  };
  hold: StockSnap & {
    checkout: Attempt | null;
    order: OrderSnap | null;
    raceAttempts: number;
    pay: number[];
    cancel: Attempt[];
  };
  last: StockSnap & {
    attempts: { shopper: string; status: number; code: string | null }[];
    order: OrderSnap | null;
  };
  paid: StockSnap & {
    checkout: Attempt | null;
    order: OrderSnap | null;
    webhooks: number[];
  };
  variantIds: string[];
}

const sendPaidWebhook = async (order: OrderRef) => {
  const payload = JSON.stringify({
    id: `evt_${crypto.randomUUID()}`,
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
  return response.status;
};

const problemCode = (error: unknown): string | null => {
  if (typeof error !== "object" || error === null || !("value" in error)) {
    return null;
  }
  const { value } = error as { value?: unknown };
  if (typeof value !== "object" || value === null || !("code" in value)) {
    return null;
  }
  const { code } = value as { code?: unknown };
  return typeof code === "string" ? code : null;
};

const emptyHold = (variantId: string): HoldTrial => ({
  variantId,
  checkoutStarted: 0,
  checkout: null,
  order: null,
  raceStarted: 0,
  pay: [],
  cancel: [],
});

const emptyCancel = (variantId: string): CancelTrial => ({
  variantId,
  checkout: null,
  order: null,
  cancelsStarted: 0,
  cancels: [],
  webhooksStarted: 0,
  webhooks: [],
});

const emptyPaid = (variantId: string): PaidTrial => ({
  variantId,
  checkout: null,
  order: null,
  webhooksStarted: 0,
  webhooks: [],
});

const actCheckoutLast = async (trial: Trial): Promise<Reply> => {
  if (trial.last.started >= 2) {
    return { status: 0 };
  }
  const index = trial.last.started;
  trial.last.started += 1;
  const shopper = index === 0 ? shopperLastA : shopperLastB;
  const { data, error, status } = await shopper.orders.checkout.post({
    items: [{ variantId: trial.last.variantId, quantity: 1 }],
    shippingAddress,
    locale: LOCALE,
  });
  trial.last.attempts.push({
    shopper: index === 0 ? "a" : "b",
    status,
    code: problemCode(error),
  });
  if (data?.order) {
    const { id, stripeSessionId, totalAmount } = data.order;
    trial.last.order = { id, stripeSessionId, totalAmount };
  }
  return { status };
};

const actCheckoutHold = async (trial: Trial): Promise<Reply> => {
  if (trial.hold.checkoutStarted >= 1) {
    return { status: 0 };
  }
  trial.hold.checkoutStarted += 1;
  const { data, error, status } = await shopperHold.orders.checkout.post({
    items: [{ variantId: trial.hold.variantId, quantity: 1 }],
    shippingAddress,
    locale: LOCALE,
  });
  trial.hold.checkout = { status, code: problemCode(error) };
  if (data?.order) {
    const { id, stripeSessionId, totalAmount } = data.order;
    trial.hold.order = { id, stripeSessionId, totalAmount };
  }
  return { status };
};

const actRaceHold = async (trial: Trial): Promise<Reply> => {
  if (trial.hold.raceStarted >= 2) {
    return { status: 0 };
  }
  const index = trial.hold.raceStarted;
  trial.hold.raceStarted += 1;
  const { order } = trial.hold;
  if (!order) {
    return { status: 0 };
  }
  if (index === 0) {
    const status = await sendPaidWebhook(order);
    trial.hold.pay.push(status);
    return { status };
  }
  const { error, status } = await admin
    .orders({ id: order.id })
    .status.patch({ status: "CANCELLED" });
  trial.hold.cancel.push({
    status,
    code: problemCode(error),
  });
  return { status };
};

const actCheckoutPending = async (trial: Trial): Promise<Reply> => {
  if (trial.pendingStarted >= 2) {
    return { status: 0 };
  }
  const index = trial.pendingStarted;
  trial.pendingStarted += 1;
  if (index === 0) {
    const { data, error, status } = await shopperCancel.orders.checkout.post({
      items: [{ variantId: trial.cancel.variantId, quantity: 1 }],
      shippingAddress,
      locale: LOCALE,
    });
    trial.cancel.checkout = {
      status,
      code: problemCode(error),
    };
    if (data?.order) {
      const { id, stripeSessionId, totalAmount } = data.order;
      trial.cancel.order = { id, stripeSessionId, totalAmount };
    }
    return { status };
  }
  const { data, error, status } = await shopperPaid.orders.checkout.post({
    items: [{ variantId: trial.paid.variantId, quantity: 1 }],
    shippingAddress,
    locale: LOCALE,
  });
  trial.paid.checkout = { status, code: problemCode(error) };
  if (data?.order) {
    const { id, stripeSessionId, totalAmount } = data.order;
    trial.paid.order = { id, stripeSessionId, totalAmount };
  }
  return { status };
};

const actCancelCancel = async (trial: Trial): Promise<Reply> => {
  if (trial.cancel.cancelsStarted >= 2) {
    return { status: 0 };
  }
  trial.cancel.cancelsStarted += 1;
  const { order } = trial.cancel;
  if (!order) {
    return { status: 0 };
  }
  const { error, status } = await admin
    .orders({ id: order.id })
    .status.patch({ status: "CANCELLED" });
  trial.cancel.cancels.push({
    status,
    code: problemCode(error),
  });
  return { status };
};

const actPayPaid = async (trial: Trial): Promise<Reply> => {
  if (trial.paid.webhooksStarted >= 2) {
    return { status: 0 };
  }
  trial.paid.webhooksStarted += 1;
  const { order } = trial.paid;
  if (!order) {
    return { status: 0 };
  }
  const status = await sendPaidWebhook(order);
  trial.paid.webhooks.push(status);
  return { status };
};

const actPayCancelled = async (trial: Trial): Promise<Reply> => {
  if (trial.cancel.webhooksStarted >= 2) {
    return { status: 0 };
  }
  trial.cancel.webhooksStarted += 1;
  const { order } = trial.cancel;
  if (!order) {
    return { status: 0 };
  }
  const status = await sendPaidWebhook(order);
  trial.cancel.webhooks.push(status);
  return { status };
};

const shop = host<Trial, Act, Reply, Snap>({
  open: async () => {
    installStubs();
    const [last, hold, cancel, paid] = await Promise.all([
      createTestVariant(testDb, { price: 1000, stock: 1 }),
      createTestVariant(testDb, { price: 1000, stock: 1 }),
      createTestVariant(testDb, { price: 1000, stock: 1 }),
      createTestVariant(testDb, { price: 1000, stock: 1 }),
    ]);
    return {
      last: {
        variantId: last.id,
        started: 0,
        attempts: [],
        order: null,
      },
      hold: emptyHold(hold.id),
      cancel: emptyCancel(cancel.id),
      paid: emptyPaid(paid.id),
      pendingStarted: 0,
      variantIds: [last.id, hold.id, cancel.id, paid.id],
    };
  },
  act: async (trial, a) => {
    switch (a.op) {
      case "checkoutLast":
        return await actCheckoutLast(trial);
      case "checkoutHold":
        return await actCheckoutHold(trial);
      case "raceHold":
        return await actRaceHold(trial);
      case "checkoutPending":
        return await actCheckoutPending(trial);
      case "cancelCancel":
        return await actCancelCancel(trial);
      case "payPaid":
        return await actPayPaid(trial);
      case "payCancelled":
        return await actPayCancelled(trial);
      default:
        return { status: 0 };
    }
  },
  observe: async (trial) => {
    const stockOf = async (variantId: string): Promise<StockSnap> => {
      const [link] = await testDb.db.query.variantInventory.findMany({
        where: { variantId },
        with: {
          inventory: { columns: { onHand: true, reserved: true } },
        },
      });
      if (!link) {
        throw new Error("variant without inventory");
      }
      const { onHand, reserved } = link.inventory;
      return { onHand, reserved, stock: onHand - reserved };
    };
    const readOrder = async (
      order: OrderRef | null,
    ): Promise<OrderSnap | null> => {
      if (!order) {
        return null;
      }
      const { data, status } = await admin.orders({ id: order.id }).get();
      return {
        id: order.id,
        status: data?.status ?? `HTTP_${status}`,
      };
    };
    const [
      lastStock,
      holdStock,
      cancelStock,
      paidStock,
      lastOrder,
      holdOrder,
      cancelOrder,
      paidOrder,
      level,
      reserved,
      listing,
      orderNumber,
    ] = await Promise.all([
      stockOf(trial.last.variantId),
      stockOf(trial.hold.variantId),
      stockOf(trial.cancel.variantId),
      stockOf(trial.paid.variantId),
      readOrder(trial.last.order),
      readOrder(trial.hold.order),
      readOrder(trial.cancel.order),
      readOrder(trial.paid.order),
      levelDrift(testDb),
      reservedDrift(testDb),
      listingDrift(testDb),
      orderNumberDrift(testDb),
    ]);
    return {
      variantIds: trial.variantIds,
      last: {
        ...lastStock,
        attempts: trial.last.attempts.map((attempt) => ({ ...attempt })),
        order: lastOrder,
      },
      hold: {
        ...holdStock,
        checkout: trial.hold.checkout && { ...trial.hold.checkout },
        order: holdOrder,
        raceAttempts: trial.hold.pay.length + trial.hold.cancel.length,
        pay: [...trial.hold.pay],
        cancel: trial.hold.cancel.map((attempt) => ({ ...attempt })),
      },
      cancel: {
        ...cancelStock,
        checkout: trial.cancel.checkout && { ...trial.cancel.checkout },
        order: cancelOrder,
        cancels: trial.cancel.cancels.map((attempt) => ({ ...attempt })),
        webhooks: [...trial.cancel.webhooks],
      },
      paid: {
        ...paidStock,
        checkout: trial.paid.checkout && { ...trial.paid.checkout },
        order: paidOrder,
        webhooks: [...trial.paid.webhooks],
      },
      drifts: {
        level: level.length,
        reserved: reserved.length,
        listing: listing.length,
        orderNumber: orderNumber.length,
      },
    };
  },
});

const knownStatus = (status: string) =>
  status === "PENDING" || status === "PAID" || status === "CANCELLED";

const checkIds = (s: Snap) => {
  assert(
    s.variantIds.length === 4 && new Set(s.variantIds).size === 4,
    "variant-ids-unique",
    "each scenario must own a distinct variant",
  );
  const orderIds = [
    s.last.order?.id,
    s.hold.order?.id,
    s.cancel.order?.id,
    s.paid.order?.id,
  ].filter((id): id is string => id !== undefined);
  assert(
    new Set(orderIds).size === orderIds.length,
    "order-ids-unique",
    "one order cannot belong to two scenarios",
  );
};

const checkStockInvariants = (
  label: string,
  stock: StockSnap,
  order: OrderSnap | null,
) => {
  assert(
    stock.reserved >= 0,
    `${label}-reserved-non-negative`,
    `${label} reserved ${stock.reserved}`,
  );
  assert(
    stock.onHand >= stock.reserved,
    `${label}-reserved-within-on-hand`,
    `${label} onHand ${stock.onHand}, reserved ${stock.reserved}`,
  );
  assert(
    stock.stock >= 0,
    `${label}-available-non-negative`,
    `${label} stock ${stock.stock}`,
  );
  assert(
    stock.onHand === stock.stock + stock.reserved,
    `${label}-on-hand-split`,
    `${label} onHand ${stock.onHand} != stock ${stock.stock} + reserved ${stock.reserved}`,
  );
  assert(
    stock.onHand === 1,
    `${label}-on-hand-conserved`,
    `${label} onHand ${stock.onHand}, expected 1`,
  );
  const heldByOrder =
    order && (order.status === "PENDING" || order.status === "PAID") ? 1 : 0;
  assert(
    stock.reserved === heldByOrder,
    `${label}-reserved-matches-order`,
    `${label} reserved ${stock.reserved}, order status ${order?.status ?? "none"}`,
  );
  if (order) {
    assert(
      knownStatus(order.status),
      `${label}-order-status-known`,
      `${label} order status ${order.status}`,
    );
  }
};

const checkStocks = (s: Snap) => {
  checkStockInvariants("last", s.last, s.last.order);
  checkStockInvariants("hold", s.hold, s.hold.order);
  checkStockInvariants("cancel", s.cancel, s.cancel.order);
  checkStockInvariants("paid", s.paid, s.paid.order);
};

const checkLast = (s: Snap) => {
  assert(
    s.last.attempts.length <= 2,
    "last-attempts-bounded",
    `last attempts ${s.last.attempts.length}`,
  );
  assert(
    s.last.attempts.every(
      (attempt) =>
        attempt.status === 201 ||
        (attempt.status === 409 && attempt.code === "INSUFFICIENT_STOCK"),
    ),
    "last-attempt-outcomes",
    JSON.stringify(s.last.attempts),
  );
  const lastCreated = s.last.attempts.filter(
    (attempt) => attempt.status === 201,
  ).length;
  const lastRefused = s.last.attempts.filter(
    (attempt) =>
      attempt.status === 409 && attempt.code === "INSUFFICIENT_STOCK",
  ).length;
  assert(
    lastCreated <= 1,
    "last-at-most-one-order",
    `${lastCreated} orders created for one unit`,
  );
  if (s.last.attempts.length === 0) {
    assert(
      s.last.order === null,
      "last-no-order-before-attempt",
      "last order exists without an attempt",
    );
  }
  if (s.last.attempts.length === 2) {
    assert(
      lastCreated === 1,
      "last-race-one-created",
      `${lastCreated} of 2 attempts created an order`,
    );
    assert(
      lastRefused === 1,
      "last-race-one-refused",
      `${lastRefused} of 2 attempts were refused`,
    );
    assert(
      s.last.order !== null && s.last.order.status === "PENDING",
      "last-race-order-pending",
      `last order status ${s.last.order?.status ?? "missing"}`,
    );
  } else if (lastCreated === 1) {
    assert(
      s.last.order !== null && s.last.order.status === "PENDING",
      "last-single-order-pending",
      `last order status ${s.last.order?.status ?? "missing"}`,
    );
  }
};

const checkHold = (s: Snap) => {
  if (s.hold.checkout) {
    assert(
      s.hold.checkout.status === 201,
      "hold-checkout-created",
      `hold checkout status ${s.hold.checkout.status}`,
    );
    assert(
      s.hold.order !== null,
      "hold-order-present",
      "hold checkout succeeded without an order",
    );
  } else {
    assert(
      s.hold.order === null,
      "hold-no-order-before-checkout",
      "hold order exists before checkout",
    );
    assert(
      s.hold.raceAttempts === 0,
      "hold-no-race-before-checkout",
      `hold race attempts ${s.hold.raceAttempts}`,
    );
  }
  assert(
    s.hold.raceAttempts <= 2,
    "hold-race-attempts-bounded",
    `hold race attempts ${s.hold.raceAttempts}`,
  );
  assert(
    s.hold.pay.every((status) => status === 200),
    "hold-webhook-statuses",
    `hold webhook statuses ${JSON.stringify(s.hold.pay)}`,
  );
  assert(
    s.hold.cancel.every(
      (attempt) => attempt.status === 200 || attempt.status === 409,
    ),
    "hold-cancel-statuses",
    JSON.stringify(s.hold.cancel),
  );
  if (s.hold.raceAttempts === 0) {
    if (s.hold.order) {
      assert(
        s.hold.order.status === "PENDING",
        "hold-pending-before-race",
        `hold order status ${s.hold.order.status}`,
      );
    }
    return;
  }
  assert(
    s.hold.order !== null,
    "hold-order-for-race",
    "race ran without a held order",
  );
  const holdStatus = s.hold.order?.status ?? "MISSING";
  assert(
    holdStatus === "PAID" || holdStatus === "CANCELLED",
    "hold-one-terminal-winner",
    `hold order status ${holdStatus}`,
  );
  if (holdStatus === "PAID") {
    assert(
      s.hold.pay.length >= 1,
      "hold-paid-by-webhook",
      "hold order is PAID without a webhook",
    );
    assert(
      s.hold.reserved === 1,
      "hold-paid-reserved-sold",
      `PAID hold reserved ${s.hold.reserved}`,
    );
    assert(
      s.hold.stock === 0,
      "hold-paid-no-available-stock",
      `PAID hold available ${s.hold.stock}`,
    );
  } else {
    assert(
      s.hold.cancel.length >= 1,
      "hold-cancelled-by-admin",
      "hold order is CANCELLED without an admin cancel",
    );
    assert(
      s.hold.reserved === 0,
      "hold-cancelled-stock-restored",
      `CANCELLED hold reserved ${s.hold.reserved}`,
    );
    assert(
      s.hold.stock === 1,
      "hold-cancelled-stock-available",
      `CANCELLED hold available ${s.hold.stock}`,
    );
  }
};

const checkCancel = (s: Snap) => {
  if (s.cancel.checkout) {
    assert(
      s.cancel.checkout.status === 201,
      "cancel-checkout-created",
      `cancel checkout status ${s.cancel.checkout.status}`,
    );
    assert(
      s.cancel.order !== null,
      "cancel-order-present",
      "cancel checkout succeeded without an order",
    );
  } else {
    assert(
      s.cancel.order === null,
      "cancel-no-order-before-checkout",
      "cancel order exists before checkout",
    );
    assert(
      s.cancel.cancels.length === 0,
      "cancel-no-cancels-before-checkout",
      "cancel attempted before checkout",
    );
  }
  assert(
    s.cancel.cancels.length <= 2,
    "cancel-attempts-bounded",
    `cancel attempts ${s.cancel.cancels.length}`,
  );
  assert(
    s.cancel.cancels.every(
      (attempt) => attempt.status === 200 || attempt.status === 409,
    ),
    "cancel-statuses",
    JSON.stringify(s.cancel.cancels),
  );
  if (s.cancel.cancels.length > 0) {
    assert(
      s.cancel.order !== null && s.cancel.order.status === "CANCELLED",
      "cancel-order-cancelled",
      `cancel order status ${s.cancel.order?.status ?? "missing"}`,
    );
    assert(
      s.cancel.reserved === 0,
      "cancel-stock-restored-once",
      `CANCELLED cancel reserved ${s.cancel.reserved}`,
    );
    assert(
      s.cancel.stock === 1,
      "cancel-stock-available-once",
      `CANCELLED cancel available ${s.cancel.stock}`,
    );
  } else if (s.cancel.order) {
    assert(
      s.cancel.order.status === "PENDING",
      "cancel-order-pending",
      `cancel order status ${s.cancel.order.status}`,
    );
  }
  assert(
    s.cancel.webhooks.every((status) => status === 200),
    "cancel-webhook-statuses",
    `cancel webhook statuses ${JSON.stringify(s.cancel.webhooks)}`,
  );
  if (s.cancel.webhooks.length > 0) {
    assert(
      s.cancel.order !== null && s.cancel.order.status === "CANCELLED",
      "cancel-webhook-no-revive",
      `cancel order status after webhook ${s.cancel.order?.status ?? "missing"}`,
    );
    assert(
      s.cancel.reserved === 0,
      "cancel-webhook-stays-restored",
      `cancel reserved after webhook ${s.cancel.reserved}`,
    );
    assert(
      s.cancel.stock === 1,
      "cancel-webhook-stays-available",
      `cancel available after webhook ${s.cancel.stock}`,
    );
    const refunds = stripe.refund.mock.calls.filter(
      ([params]) =>
        (params as { payment_intent?: string } | undefined)?.payment_intent ===
        `pi_${s.cancel.order?.id}`,
    );
    assert(
      refunds.length === 1,
      "cancel-webhook-refunded-once",
      `refunds ${refunds.length}`,
    );
  }
};

const checkPaid = (s: Snap) => {
  if (s.paid.checkout) {
    assert(
      s.paid.checkout.status === 201,
      "paid-checkout-created",
      `paid checkout status ${s.paid.checkout.status}`,
    );
    assert(
      s.paid.order !== null,
      "paid-order-present",
      "paid checkout succeeded without an order",
    );
  } else {
    assert(
      s.paid.order === null,
      "paid-no-order-before-checkout",
      "paid order exists before checkout",
    );
    assert(
      s.paid.webhooks.length === 0,
      "paid-no-webhook-before-checkout",
      "paid webhook sent before checkout",
    );
  }
  assert(
    s.paid.webhooks.length <= 2,
    "paid-webhook-attempts-bounded",
    `paid webhooks ${s.paid.webhooks.length}`,
  );
  assert(
    s.paid.webhooks.every((status) => status === 200),
    "paid-webhook-statuses",
    JSON.stringify(s.paid.webhooks),
  );
  if (s.paid.webhooks.length > 0) {
    assert(
      s.paid.order !== null && s.paid.order.status === "PAID",
      "paid-webhook-transition",
      `paid order status ${s.paid.order?.status ?? "missing"}`,
    );
    assert(
      s.paid.reserved === 1,
      "paid-reserved-once",
      `PAID order reserved ${s.paid.reserved}`,
    );
    assert(
      s.paid.stock === 0,
      "paid-no-available-stock-once",
      `PAID order available ${s.paid.stock}`,
    );
  } else if (s.paid.order) {
    assert(
      s.paid.order.status === "PENDING",
      "paid-order-pending",
      `paid order status ${s.paid.order.status}`,
    );
  }
};

const checkDrifts = (s: Snap) => {
  assert(
    s.drifts.level === 0,
    "drift-level-empty",
    `${s.drifts.level} inventories with level drift`,
  );
  assert(
    s.drifts.reserved === 0,
    "drift-reserved-empty",
    `${s.drifts.reserved} inventories with reserved drift`,
  );
  assert(
    s.drifts.listing === 0,
    "drift-listing-empty",
    `${s.drifts.listing} products with listing drift`,
  );
  assert(
    s.drifts.orderNumber === 0,
    "drift-order-number-empty",
    `${s.drifts.orderNumber} stores with order number drift`,
  );
};

export default test<Act, Record<string, never>, { shop: typeof shop }>({
  id: "order-hold-races",
  maxSteps: 14,
  concurrency: 2,
  hosts: { shop },
  state: () => ({}),
  choices(w): Choice<Act>[] {
    const s = w.snapshots.shop;
    if (s.last.attempts.length < 2) {
      return Array.from({ length: 2 - s.last.attempts.length }, () =>
        choice<Act>({ op: "checkoutLast" }),
      );
    }
    if (!s.hold.checkout) {
      return [choice<Act>({ op: "checkoutHold" })];
    }
    if (s.hold.raceAttempts < 2) {
      return Array.from({ length: 2 - s.hold.raceAttempts }, () =>
        choice<Act>({ op: "raceHold" }),
      );
    }
    const pendingCheckouts =
      (s.cancel.checkout ? 0 : 1) + (s.paid.checkout ? 0 : 1);
    if (pendingCheckouts > 0) {
      return Array.from({ length: pendingCheckouts }, () =>
        choice<Act>({ op: "checkoutPending" }),
      );
    }
    if (s.cancel.cancels.length < 2) {
      return Array.from({ length: 2 - s.cancel.cancels.length }, () =>
        choice<Act>({ op: "cancelCancel" }),
      );
    }
    if (s.paid.webhooks.length < 2) {
      return Array.from({ length: 2 - s.paid.webhooks.length }, () =>
        choice<Act>({ op: "payPaid" }),
      );
    }
    if (s.cancel.webhooks.length < 2) {
      return Array.from({ length: 2 - s.cancel.webhooks.length }, () =>
        choice<Act>({ op: "payCancelled" }),
      );
    }
    return [];
  },
  act(w, a) {
    w.hosts.shop.send(a);
  },
  check(w) {
    const s = w.snapshots.shop;
    checkIds(s);
    checkStocks(s);
    checkLast(s);
    checkHold(s);
    checkCancel(s);
    checkPaid(s);
    checkDrifts(s);
  },
});
