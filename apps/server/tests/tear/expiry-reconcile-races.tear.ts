import type { Choice } from "@anomaly/tear/mbt";

import { testDb } from "../tear/harness";
import { installStubs } from "../tear/stubs";

const { treaty } = await import("@elysia/eden");
const { ordersRouter } = await import("@rechop/server/modules/orders");
const { discountRouter } = await import("@rechop/server/modules/discounts");
const authPlugin = await import("@rechop/server/plugins/auth.plugin");
const { stripeClient } = await import("@rechop/server/lib/stripe");
const mbt = await import("@anomaly/tear/mbt");
const { choice, host, test } = mbt;
const assert: typeof mbt.assert = mbt.assert;
const {
  createSessionCookie,
  createShopper,
  createTestVariant,
  LOCALE,
  mockStripe,
  randomLowerString,
  shippingAddress,
} = await import("../utils/helper");
type Shopper = Awaited<ReturnType<typeof createShopper>>;

const {
  discountUsedDrift,
  levelDrift,
  listingDrift,
  orderDiscountDrift,
  orderNumberDrift,
  reservedDrift,
} = await import("../utils/drift");
const { discountCodeTable, orderTable } = await import("../../drizzle/schema");
const { eq, inArray, sql } = await import("drizzle-orm");

type VariantKey = "p1" | "p2" | "p3a" | "p3b" | "p4";
type BuyerKey3 = "b3" | "b4";
type BuyerKey4 = "h2" | "h3";
type SlotKey = "a" | "b";

interface OrderRef {
  id: string;
  stripeSessionId: string;
  totalAmount: number;
}

interface TrackedOrder extends OrderRef {
  variantId: string;
}

interface Attempt {
  code: string | null;
  status: number;
}

interface BuyerOutcome extends Attempt {
  order: OrderRef | null;
}

interface BuyerOutcomeSnap {
  code: string | null;
  orderId: string | null;
  status: number;
}

interface Trial {
  codeC: { code: string; id: string };
  codeD: { code: string; id: string };
  inventoryIds: Record<VariantKey, string>;
  orders: TrackedOrder[];
  r1: {
    buy: BuyerOutcome | null;
    holder: OrderRef | null;
    holderExpired: boolean;
    latePaid: number | null;
    raceStarted: number;
    webhook: Attempt | null;
  };
  r2: {
    buy: BuyerOutcome | null;
    holder: OrderRef | null;
    holderExpired: boolean;
  };
  r3a: {
    buyers: Record<BuyerKey3, BuyerOutcome | null>;
    holder: OrderRef | null;
    holderExpired: boolean;
    started: number;
  };
  r3b: {
    aged: boolean;
    old: OrderRef | null;
    slots: Record<SlotKey, BuyerOutcome | null>;
    started: number;
  };
  r4: {
    buyers: Record<BuyerKey4, BuyerOutcome | null>;
    started: number;
  };
  shoppers: { h1: Shopper; b2: Shopper; b4: Shopper; r1: Shopper };
  started: {
    age3b: boolean;
    buy2: boolean;
    expire1: boolean;
    expire2: boolean;
    expire3a: boolean;
    latePaid1: boolean;
    setup1: boolean;
    setup2: boolean;
    setup3a: boolean;
    setup3b: boolean;
  };
  variantIds: Record<VariantKey, string>;
}

type Act =
  | { op: "setup1" }
  | { op: "expire1" }
  | { op: "race1" }
  | { op: "latePaid1" }
  | { op: "setup2" }
  | { op: "expire2" }
  | { op: "buy2" }
  | { op: "setup3a" }
  | { op: "expire3a" }
  | { op: "buy3a" }
  | { op: "setup3b" }
  | { op: "age3b" }
  | { op: "replace3b" }
  | { op: "buy4" };

interface Reply {
  code: string | null;
  status: number;
}

interface StockSnap {
  onHand: number;
  reserved: number;
}

interface OrderSnap {
  dbClosedAt: boolean;
  dbDiscount: number;
  dbNumber: number;
  dbPaidAt: boolean;
  dbShipping: number;
  dbStatus: string;
  dbSubtotal: number;
  dbTotal: number;
  discountCodeId: string | null;
  id: string;
  variantId: string;
}

interface ListedOrderSnap {
  id: string;
  number: number;
  status: string;
}

interface CodeSnap {
  id: string;
  usageLimit: number | null;
  used: number;
}

interface Snap {
  codes: { c: CodeSnap; d: CodeSnap };
  drifts: {
    discountUsed: number;
    level: number;
    listing: number;
    orderDiscount: number;
    orderNumber: number;
    reserved: number;
  };
  listed: ListedOrderSnap[];
  orders: OrderSnap[];
  r1: {
    buy: BuyerOutcomeSnap | null;
    holderExpired: boolean;
    holderId: string | null;
    latePaid: number | null;
    raceStarted: number;
    webhook: Attempt | null;
  };
  r2: {
    buy: BuyerOutcomeSnap | null;
    holderExpired: boolean;
    holderId: string | null;
  };
  r3a: {
    buyers: Record<BuyerKey3, BuyerOutcomeSnap | null>;
    holderExpired: boolean;
    holderId: string | null;
    started: number;
  };
  r3b: {
    aged: boolean;
    oldId: string | null;
    oldSessionStatus: string | null;
    slots: Record<SlotKey, BuyerOutcomeSnap | null>;
    started: number;
  };
  r4: {
    buyers: Record<BuyerKey4, BuyerOutcomeSnap | null>;
    started: number;
  };
  stock: Record<VariantKey, StockSnap>;
  variantIds: Record<VariantKey, string>;
}

let webhookRequest = 0;
const webhookIp = () => {
  const current = webhookRequest;
  webhookRequest += 1;
  return `198.51.${Math.floor(current / 254) % 256}.${(current % 254) + 1}`;
};

const stripe = await mockStripe();
const adminCookie = await createSessionCookie(testDb);
const admin = treaty(ordersRouter, { headers: { cookie: adminCookie } });
const discountAdmin = treaty(discountRouter, {
  headers: { cookie: adminCookie },
});
const [shopperB1, shopperH2] = await Promise.all([
  createShopper(testDb),
  createShopper(testDb),
]);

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

const refOf = (order: {
  id: string;
  stripeSessionId: string;
  totalAmount: number;
}): OrderRef => ({
  id: order.id,
  stripeSessionId: order.stripeSessionId,
  totalAmount: order.totalAmount,
});

const sendExpiredWebhook = async (order: OrderRef) => {
  const payload = JSON.stringify({
    id: `evt_${crypto.randomUUID()}`,
    object: "event",
    type: "checkout.session.expired",
    data: {
      object: {
        mode: "payment",
        id: order.stripeSessionId,
        metadata: { orderId: order.id },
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

const ageToExpired = async (order: OrderRef) => {
  await testDb.db
    .update(orderTable)
    .set({ expiresAt: sql`now() - interval '1 minute'` })
    .where(eq(orderTable.id, order.id));
  stripe.statuses.set(order.stripeSessionId, "expired");
};

const ageToComplete = async (order: OrderRef) => {
  await testDb.db
    .update(orderTable)
    .set({ expiresAt: sql`now() - interval '1 minute'` })
    .where(eq(orderTable.id, order.id));
  stripe.statuses.set(order.stripeSessionId, "complete");
};

const ageCreated = async (order: OrderRef) => {
  await testDb.db
    .update(orderTable)
    .set({ createdAt: sql`now() - interval '1 minute'` })
    .where(eq(orderTable.id, order.id));
};

let openCounter = 0;

const shop = host<Trial, Act, Reply, Snap>({
  open: async () => {
    installStubs();
    const suffix = openCounter;
    openCounter += 1;
    const codeCText = `EXPC${suffix}${randomLowerString(6).toUpperCase()}`;
    const codeDText = `EXPD${suffix}${randomLowerString(6).toUpperCase()}`;
    const { data: discountC, error: discountCError } =
      await discountAdmin.discounts.post({
        translations: [{ locale: LOCALE, name: `limited expiry ${suffix}` }],
        kind: "PERCENT",
        value: 10,
        appliesTo: "ORDER",
        codes: { code: codeCText, usageLimit: 1 },
      });
    if (discountCError || !discountC) {
      throw new Error(
        `limited discount setup failed: ${JSON.stringify(discountCError)}`,
      );
    }
    const [codeCRow] = discountC.codes;
    if (!codeCRow) {
      throw new Error("limited discount has no code");
    }
    const { data: discountD, error: discountDError } =
      await discountAdmin.discounts.post({
        translations: [{ locale: LOCALE, name: `replaced expiry ${suffix}` }],
        kind: "PERCENT",
        value: 10,
        appliesTo: "ORDER",
        oncePerCustomer: true,
        codes: { code: codeDText, usageLimit: 1 },
      });
    if (discountDError || !discountD) {
      throw new Error(
        `replaced discount setup failed: ${JSON.stringify(discountDError)}`,
      );
    }
    const [codeDRow] = discountD.codes;
    if (!codeDRow) {
      throw new Error("replaced discount has no code");
    }
    const [v1, v2, v3a, v3b, v4, h1, b2, b4, r1] = await Promise.all([
      createTestVariant(testDb, { price: 1000, stock: 1 }),
      createTestVariant(testDb, { price: 1000, stock: 1 }),
      createTestVariant(testDb, { price: 1000, stock: 2 }),
      createTestVariant(testDb, { price: 1000, stock: 5 }),
      createTestVariant(testDb, { price: 1000, stock: 2 }),
      createShopper(testDb),
      createShopper(testDb),
      createShopper(testDb),
      createShopper(testDb),
    ]);
    return {
      codeC: { code: codeCRow.code, id: codeCRow.id },
      codeD: { code: codeDRow.code, id: codeDRow.id },
      orders: [],
      r1: {
        buy: null,
        holder: null,
        holderExpired: false,
        latePaid: null,
        raceStarted: 0,
        webhook: null,
      },
      r2: {
        buy: null,
        holder: null,
        holderExpired: false,
      },
      r3a: {
        buyers: { b3: null, b4: null },
        holder: null,
        holderExpired: false,
        started: 0,
      },
      r3b: {
        aged: false,
        old: null,
        slots: { a: null, b: null },
        started: 0,
      },
      r4: {
        buyers: { h2: null, h3: null },
        started: 0,
      },
      inventoryIds: {
        p1: v1.inventoryId,
        p2: v2.inventoryId,
        p3a: v3a.inventoryId,
        p3b: v3b.inventoryId,
        p4: v4.inventoryId,
      },
      shoppers: { h1, b2, b4, r1 },
      started: {
        age3b: false,
        buy2: false,
        expire1: false,
        expire2: false,
        expire3a: false,
        latePaid1: false,
        setup1: false,
        setup2: false,
        setup3a: false,
        setup3b: false,
      },
      variantIds: {
        p1: v1.id,
        p2: v2.id,
        p3a: v3a.id,
        p3b: v3b.id,
        p4: v4.id,
      },
    };
  },
  act: async (trial, a) => {
    switch (a.op) {
      case "setup1": {
        if (trial.started.setup1) {
          return { status: 0, code: null };
        }
        trial.started.setup1 = true;
        const { data, error, status } = await trial.shoppers.h1.orders.checkout.post({
          items: [{ variantId: trial.variantIds.p1, quantity: 1 }],
          shippingAddress,
          locale: LOCALE,
        });
        if (data?.order) {
          const ref = refOf(data.order);
          trial.r1.holder = ref;
          trial.orders.push({ ...ref, variantId: trial.variantIds.p1 });
        }
        return { status: Number(status), code: problemCode(error) };
      }
      case "expire1": {
        if (trial.started.expire1) {
          return { status: 0, code: null };
        }
        trial.started.expire1 = true;
        const holder = trial.r1.holder;
        if (!holder) {
          return { status: 0, code: null };
        }
        await ageToExpired(holder);
        trial.r1.holderExpired = true;
        return { status: 0, code: null };
      }
      case "race1": {
        if (trial.r1.raceStarted >= 2) {
          return { status: 0, code: null };
        }
        const index = trial.r1.raceStarted;
        trial.r1.raceStarted += 1;
        if (index === 0) {
          const { data, error, status } = await shopperB1.orders.checkout.post({
            items: [{ variantId: trial.variantIds.p1, quantity: 1 }],
            shippingAddress,
            locale: LOCALE,
          });
          const order = data?.order ? refOf(data.order) : null;
          if (order) {
            trial.orders.push({ ...order, variantId: trial.variantIds.p1 });
          }
          const outcome: BuyerOutcome = {
            status: Number(status),
            code: problemCode(error),
            order,
          };
          trial.r1.buy = outcome;
          return { status: outcome.status, code: outcome.code };
        }
        const holder = trial.r1.holder;
        if (!holder) {
          return { status: 0, code: null };
        }
        const status = await sendExpiredWebhook(holder);
        trial.r1.webhook = { status, code: null };
        return { status, code: null };
      }
      case "latePaid1": {
        if (trial.started.latePaid1) {
          return { status: 0, code: null };
        }
        trial.started.latePaid1 = true;
        const holder = trial.r1.holder;
        if (!holder) {
          return { status: 0, code: null };
        }
        const status = await sendPaidWebhook(holder);
        trial.r1.latePaid = status;
        return { status, code: null };
      }
      case "setup2": {
        if (trial.started.setup2) {
          return { status: 0, code: null };
        }
        trial.started.setup2 = true;
        const { data, error, status } = await shopperH2.orders.checkout.post({
          items: [{ variantId: trial.variantIds.p2, quantity: 1 }],
          shippingAddress,
          locale: LOCALE,
        });
        if (data?.order) {
          const ref = refOf(data.order);
          trial.r2.holder = ref;
          trial.orders.push({ ...ref, variantId: trial.variantIds.p2 });
        }
        return { status: Number(status), code: problemCode(error) };
      }
      case "expire2": {
        if (trial.started.expire2) {
          return { status: 0, code: null };
        }
        trial.started.expire2 = true;
        const holder = trial.r2.holder;
        if (!holder) {
          return { status: 0, code: null };
        }
        await ageToComplete(holder);
        trial.r2.holderExpired = true;
        return { status: 0, code: null };
      }
      case "buy2": {
        if (trial.started.buy2) {
          return { status: 0, code: null };
        }
        trial.started.buy2 = true;
        const { data, error, status } = await trial.shoppers.b2.orders.checkout.post({
          items: [{ variantId: trial.variantIds.p2, quantity: 2 }],
          shippingAddress,
          locale: LOCALE,
        });
        const order = data?.order ? refOf(data.order) : null;
        if (order) {
          trial.orders.push({ ...order, variantId: trial.variantIds.p2 });
        }
        const outcome: BuyerOutcome = {
          status: Number(status),
          code: problemCode(error),
          order,
        };
        trial.r2.buy = outcome;
        return { status: outcome.status, code: outcome.code };
      }
      case "setup3a": {
        if (trial.started.setup3a) {
          return { status: 0, code: null };
        }
        trial.started.setup3a = true;
        const { data, error, status } = await trial.shoppers.h1.orders.checkout.post({
          items: [{ variantId: trial.variantIds.p3a, quantity: 1 }],
          shippingAddress,
          locale: LOCALE,
          discountCode: trial.codeC.code,
        });
        if (data?.order) {
          const ref = refOf(data.order);
          trial.r3a.holder = ref;
          trial.orders.push({ ...ref, variantId: trial.variantIds.p3a });
        }
        return { status: Number(status), code: problemCode(error) };
      }
      case "expire3a": {
        if (trial.started.expire3a) {
          return { status: 0, code: null };
        }
        trial.started.expire3a = true;
        const holder = trial.r3a.holder;
        if (!holder) {
          return { status: 0, code: null };
        }
        await ageToExpired(holder);
        trial.r3a.holderExpired = true;
        return { status: 0, code: null };
      }
      case "buy3a": {
        if (trial.r3a.started >= 2) {
          return { status: 0, code: null };
        }
        const index = trial.r3a.started;
        trial.r3a.started += 1;
        const buyer: BuyerKey3 = index === 0 ? "b3" : "b4";
        const shopper = buyer === "b3" ? trial.shoppers.b2 : trial.shoppers.b4;
        const { data, error, status } = await shopper.orders.checkout.post({
          items: [{ variantId: trial.variantIds.p3a, quantity: 1 }],
          shippingAddress,
          locale: LOCALE,
          discountCode: trial.codeC.code,
        });
        const order = data?.order ? refOf(data.order) : null;
        if (order) {
          trial.orders.push({ ...order, variantId: trial.variantIds.p3a });
        }
        const outcome: BuyerOutcome = {
          status: Number(status),
          code: problemCode(error),
          order,
        };
        trial.r3a.buyers[buyer] = outcome;
        return { status: outcome.status, code: outcome.code };
      }
      case "setup3b": {
        if (trial.started.setup3b) {
          return { status: 0, code: null };
        }
        trial.started.setup3b = true;
        const { data, error, status } = await trial.shoppers.r1.orders.checkout.post({
          items: [{ variantId: trial.variantIds.p3b, quantity: 1 }],
          shippingAddress,
          locale: LOCALE,
          discountCode: trial.codeD.code,
        });
        if (data?.order) {
          const ref = refOf(data.order);
          trial.r3b.old = ref;
          trial.orders.push({ ...ref, variantId: trial.variantIds.p3b });
        }
        return { status: Number(status), code: problemCode(error) };
      }
      case "age3b": {
        if (trial.started.age3b) {
          return { status: 0, code: null };
        }
        trial.started.age3b = true;
        const old = trial.r3b.old;
        if (!old) {
          return { status: 0, code: null };
        }
        await ageCreated(old);
        trial.r3b.aged = true;
        return { status: 0, code: null };
      }
      case "replace3b": {
        if (trial.r3b.started >= 2) {
          return { status: 0, code: null };
        }
        const index = trial.r3b.started;
        trial.r3b.started += 1;
        const slot: SlotKey = index === 0 ? "a" : "b";
        const { data, error, status } = await trial.shoppers.r1.orders.checkout.post({
          items: [{ variantId: trial.variantIds.p3b, quantity: 1 }],
          shippingAddress,
          locale: LOCALE,
          discountCode: trial.codeD.code,
        });
        const order = data?.order ? refOf(data.order) : null;
        if (order) {
          trial.orders.push({ ...order, variantId: trial.variantIds.p3b });
        }
        const outcome: BuyerOutcome = {
          status: Number(status),
          code: problemCode(error),
          order,
        };
        trial.r3b.slots[slot] = outcome;
        return { status: outcome.status, code: outcome.code };
      }
      case "buy4": {
        if (trial.r4.started >= 2) {
          return { status: 0, code: null };
        }
        const index = trial.r4.started;
        trial.r4.started += 1;
        const buyer: BuyerKey4 = index === 0 ? "h2" : "h3";
        const shopper = buyer === "h2" ? shopperH2 : trial.shoppers.h1;
        const { data, error, status } = await shopper.orders.checkout.post({
          items: [{ variantId: trial.variantIds.p4, quantity: 1 }],
          shippingAddress,
          locale: LOCALE,
        });
        const order = data?.order ? refOf(data.order) : null;
        if (order) {
          trial.orders.push({ ...order, variantId: trial.variantIds.p4 });
        }
        const outcome: BuyerOutcome = {
          status: Number(status),
          code: problemCode(error),
          order,
        };
        trial.r4.buyers[buyer] = outcome;
        return { status: outcome.status, code: outcome.code };
      }
      default:
        return { status: 0, code: null };
    }
  },
  observe: async (trial) => {
    const attemptSnap = (attempt: Attempt | null): Attempt | null =>
      attempt && { status: attempt.status, code: attempt.code };
    const outcomeSnap = (
      outcome: BuyerOutcome | null,
    ): BuyerOutcomeSnap | null =>
      outcome && {
        status: outcome.status,
        code: outcome.code,
        orderId: outcome.order?.id ?? null,
      };
    const ids = trial.orders.map(({ id }) => id);
    const rows = ids.length
      ? await testDb.db
          .select({
            id: orderTable.id,
            number: orderTable.number,
            status: orderTable.status,
            subtotalAmount: orderTable.subtotalAmount,
            shippingAmount: orderTable.shippingAmount,
            discountAmount: orderTable.discountAmount,
            totalAmount: orderTable.totalAmount,
            discountCodeId: orderTable.discountCodeId,
            paidAt: orderTable.paidAt,
            closedAt: orderTable.closedAt,
          })
          .from(orderTable)
          .where(inArray(orderTable.id, ids))
      : [];
    const rowsById = new Map(rows.map((row) => [row.id, row]));
    const trackedIds = new Set(ids);
    const listBatches = await Promise.all(
      (["p1", "p2", "p3a", "p3b", "p4"] as const).map(async (key) => {
        const { data: listedRows, error: listError } =
          await admin.orders.get({
            query: { take: 100, inventoryId: trial.inventoryIds[key] },
          });
        return listError || !listedRows ? [] : listedRows;
      }),
    );
    const listedById = new Map<string, ListedOrderSnap>();
    for (const batch of listBatches) {
      for (const order of batch) {
        if (trackedIds.has(order.id)) {
          listedById.set(order.id, {
            id: order.id,
            number: order.number,
            status: order.status,
          });
        }
      }
    }
    const listed: ListedOrderSnap[] = ids.flatMap((id) => {
      const order = listedById.get(id);
      return order ? [order] : [];
    });
    const orders = trial.orders.map((tracked): OrderSnap => {
      const row = rowsById.get(tracked.id);
      return {
        id: tracked.id,
        variantId: tracked.variantId,
        dbStatus: row?.status ?? "MISSING",
        dbNumber: row?.number ?? -1,
        dbSubtotal: row?.subtotalAmount ?? -1,
        dbShipping: row?.shippingAmount ?? -1,
        dbDiscount: row?.discountAmount ?? -1,
        dbTotal: row?.totalAmount ?? -1,
        discountCodeId: row?.discountCodeId ?? null,
        dbPaidAt: Boolean(row?.paidAt),
        dbClosedAt: Boolean(row?.closedAt),
      };
    });
    const codeRows = await testDb.db
      .select({
        id: discountCodeTable.id,
        used: discountCodeTable.used,
        usageLimit: discountCodeTable.usageLimit,
      })
      .from(discountCodeTable)
      .where(
        inArray(discountCodeTable.id, [trial.codeC.id, trial.codeD.id]),
      );
    const codeOf = (id: string): CodeSnap => {
      const row = codeRows.find((candidate) => candidate.id === id);
      if (!row) {
        throw new Error(`discount code row ${id} missing`);
      }
      return { id: row.id, used: row.used, usageLimit: row.usageLimit };
    };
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
      return {
        onHand: link.inventory.onHand,
        reserved: link.inventory.reserved,
      };
    };
    const variantKeys: VariantKey[] = ["p1", "p2", "p3a", "p3b", "p4"];
    const stockEntries = await Promise.all(
      variantKeys.map(
        async (key) =>
          [key, await stockOf(trial.variantIds[key])] as const,
      ),
    );
    const stock = Object.fromEntries(stockEntries) as Record<
      VariantKey,
      StockSnap
    >;
    const [level, reserved, listing, orderNumber, orderDiscount, discountUsed] =
      await Promise.all([
        levelDrift(testDb),
        reservedDrift(testDb),
        listingDrift(testDb),
        orderNumberDrift(testDb),
        orderDiscountDrift(testDb),
        discountUsedDrift(testDb),
      ]);
    return {
      codes: { c: codeOf(trial.codeC.id), d: codeOf(trial.codeD.id) },
      drifts: {
        level: level.length,
        reserved: reserved.length,
        listing: listing.length,
        orderNumber: orderNumber.length,
        orderDiscount: orderDiscount.length,
        discountUsed: discountUsed.length,
      },
      listed,
      orders,
      variantIds: { ...trial.variantIds },
      stock,
      r1: {
        buy: outcomeSnap(trial.r1.buy),
        holderExpired: trial.r1.holderExpired,
        holderId: trial.r1.holder?.id ?? null,
        latePaid: trial.r1.latePaid,
        raceStarted: trial.r1.raceStarted,
        webhook: attemptSnap(trial.r1.webhook),
      },
      r2: {
        buy: outcomeSnap(trial.r2.buy),
        holderExpired: trial.r2.holderExpired,
        holderId: trial.r2.holder?.id ?? null,
      },
      r3a: {
        buyers: {
          b3: outcomeSnap(trial.r3a.buyers.b3),
          b4: outcomeSnap(trial.r3a.buyers.b4),
        },
        holderExpired: trial.r3a.holderExpired,
        holderId: trial.r3a.holder?.id ?? null,
        started: trial.r3a.started,
      },
      r3b: {
        aged: trial.r3b.aged,
        oldId: trial.r3b.old?.id ?? null,
        oldSessionStatus: trial.r3b.old
          ? (stripe.statuses.get(trial.r3b.old.stripeSessionId) ?? null)
          : null,
        slots: {
          a: outcomeSnap(trial.r3b.slots.a),
          b: outcomeSnap(trial.r3b.slots.b),
        },
        started: trial.r3b.started,
      },
      r4: {
        buyers: {
          h2: outcomeSnap(trial.r4.buyers.h2),
          h3: outcomeSnap(trial.r4.buyers.h3),
        },
        started: trial.r4.started,
      },
    };
  },
  close: () => {},
});

const check = (s: Snap) => {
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
  assert(
    s.drifts.orderDiscount === 0,
    "drift-order-discount-empty",
    `${s.drifts.orderDiscount} orders with order discount drift`,
  );
  assert(
    s.drifts.discountUsed === 0,
    "drift-discount-used-empty",
    `${s.drifts.discountUsed} codes with used drift`,
  );
  const ids = s.orders.map(({ id }) => id);
  assert(
    new Set(ids).size === ids.length,
    "order-ids-unique",
    `ids ${ids.join(",")}`,
  );
  assert(
    s.listed.length === s.orders.length,
    "admin-list-count",
    `listed ${s.listed.length} vs tracked ${s.orders.length}`,
  );
  const sortedNumbers = s.listed
    .map(({ number }) => number)
    .toSorted((left, right) => left - right);
  for (let index = 0; index < sortedNumbers.length; index += 1) {
    const number = sortedNumbers[index] as number;
    assert(
      number >= 1001,
      "order-number-in-range",
      `tracked number ${number}`,
    );
    if (index > 0) {
      const previous = sortedNumbers[index - 1] as number;
      assert(
        number === previous + 1,
        "order-numbers-contiguous",
        `${previous} -> ${number}`,
      );
    }
  }
  const listedById = new Map(s.listed.map((entry) => [entry.id, entry]));
  for (const order of s.orders) {
    assert(
      order.dbStatus === "PENDING" ||
        order.dbStatus === "PAID" ||
        order.dbStatus === "CANCELLED",
      "order-status-known",
      `${order.id} status ${order.dbStatus}`,
    );
    const listedEntry = listedById.get(order.id);
    assert(
      listedEntry !== undefined,
      "admin-list-order-present",
      `${order.id} missing from list`,
    );
    assert(
      listedEntry?.status === order.dbStatus,
      "admin-list-status",
      `${listedEntry?.status} vs ${order.dbStatus}`,
    );
    assert(
      listedEntry?.number === order.dbNumber,
      "admin-list-number",
      `${listedEntry?.number} vs ${order.dbNumber}`,
    );
    assert(
      order.dbSubtotal === 1000,
      "order-subtotal",
      `${order.id} subtotal ${order.dbSubtotal}`,
    );
    assert(
      order.dbShipping === 500,
      "order-shipping",
      `${order.id} shipping ${order.dbShipping}`,
    );
    assert(
      order.dbDiscount === 0 || order.dbDiscount === 100,
      "order-discount",
      `${order.id} discount ${order.dbDiscount}`,
    );
    assert(
      order.dbTotal ===
        order.dbSubtotal - order.dbDiscount + order.dbShipping,
      "order-total-formula",
      `${order.id} total ${order.dbTotal}`,
    );
    assert(
      order.dbPaidAt === (order.dbStatus === "PAID"),
      "order-paid-at-matches-status",
      `${order.id} ${order.dbStatus} paidAt=${order.dbPaidAt}`,
    );
    assert(
      order.dbClosedAt === (order.dbStatus === "CANCELLED"),
      "order-closed-at-matches-status",
      `${order.id} ${order.dbStatus} closedAt=${order.dbClosedAt}`,
    );
  }
  const expectedOnHand: Record<VariantKey, number> = {
    p1: 1,
    p2: 1,
    p3a: 2,
    p3b: 5,
    p4: 2,
  };
  const variantKeys: VariantKey[] = ["p1", "p2", "p3a", "p3b", "p4"];
  for (const key of variantKeys) {
    const stock = s.stock[key];
    assert(
      stock.onHand === expectedOnHand[key],
      `stock-${key}-on-hand`,
      `${key} onHand ${stock.onHand} expected ${expectedOnHand[key]}`,
    );
    assert(
      stock.reserved >= 0,
      `stock-${key}-reserved-non-negative`,
      `${key} reserved ${stock.reserved}`,
    );
    assert(
      stock.onHand - stock.reserved >= 0,
      `stock-${key}-available-non-negative`,
      `${key} available ${stock.onHand - stock.reserved}`,
    );
    const open = s.orders.filter(
      (order) =>
        order.variantId === s.variantIds[key] &&
        (order.dbStatus === "PENDING" || order.dbStatus === "PAID"),
    ).length;
    assert(
      stock.reserved === open,
      `stock-${key}-reserved-matches-open-orders`,
      `${key} reserved ${stock.reserved} open ${open}`,
    );
  }
  for (const [name, code] of [
    ["c", s.codes.c],
    ["d", s.codes.d],
  ] as const) {
    assert(
      code.used >= 0,
      `code-${name}-used-non-negative`,
      `${name} used ${code.used}`,
    );
    assert(
      code.usageLimit !== null && code.used <= code.usageLimit,
      `code-${name}-used-within-limit`,
      `${name} used ${code.used} limit ${String(code.usageLimit)}`,
    );
    const redeemed = s.orders.filter(
      (order) =>
        order.discountCodeId === code.id && order.dbStatus !== "CANCELLED",
    ).length;
    assert(
      code.used === redeemed,
      `code-${name}-used-matches-orders`,
      `${name} used ${code.used} redeemed ${redeemed}`,
    );
  }
  assert(
    s.orders.filter(
      (order) =>
        order.discountCodeId === s.codes.d.id &&
        order.dbStatus !== "CANCELLED",
    ).length <= 1,
    "code-d-once-per-customer",
    "more than one non-cancelled order for one customer's once-per-customer code",
  );

  if (s.r1.holderId === null) {
    assert(
      s.r1.buy === null &&
        s.r1.webhook === null &&
        s.r1.latePaid === null,
      "r1-idle-before-setup",
      "r1 actions ran before its order existed",
    );
  } else {
    const holder = s.orders.find((order) => order.id === s.r1.holderId);
    assert(
      holder !== undefined,
      "r1-holder-tracked",
      `${s.r1.holderId} missing`,
    );
    if (!s.r1.holderExpired) {
      assert(
        holder?.dbStatus === "PENDING",
        "r1-holder-pending-before-expiry",
        `status ${holder?.dbStatus}`,
      );
      assert(
        s.r1.buy === null &&
          s.r1.webhook === null &&
          s.r1.latePaid === null,
        "r1-no-race-before-expiry",
        "r1 race ran before expiry",
      );
    } else if (!(s.r1.buy || s.r1.webhook)) {
      assert(
        holder?.dbStatus === "PENDING",
        "r1-holder-pending-until-race",
        `status ${holder?.dbStatus}`,
      );
    }
    if (s.r1.buy) {
      assert(
        s.r1.buy.status === 201,
        "r1-buy-created",
        `buy status ${s.r1.buy.status} (${String(s.r1.buy.code)})`,
      );
      assert(
        s.r1.buy.orderId !== null,
        "r1-buy-order-tracked",
        "buy 201 without order id",
      );
    }
    if (s.r1.webhook) {
      assert(
        s.r1.webhook.status === 200,
        "r1-expired-webhook-ok",
        `webhook status ${s.r1.webhook.status}`,
      );
    }
    if (s.r1.buy || s.r1.webhook) {
      assert(
        holder?.dbStatus === "CANCELLED",
        "r1-holder-cancelled-once",
        `holder status ${holder?.dbStatus}`,
      );
    }
    if (s.r1.buy?.orderId) {
      const winner = s.orders.find(
        (order) => order.id === s.r1.buy?.orderId,
      );
      assert(
        winner !== undefined,
        "r1-winner-tracked",
        `${s.r1.buy.orderId} missing`,
      );
      assert(
        winner?.dbStatus === "PENDING",
        "r1-winner-pending",
        `winner status ${winner?.dbStatus}`,
      );
    }
    if (s.r1.latePaid !== null) {
      assert(
        s.r1.latePaid === 200,
        "r1-late-paid-webhook-ok",
        `late paid webhook ${s.r1.latePaid}`,
      );
    }
    if (s.r1.latePaid !== null) {
      assert(
        holder?.dbStatus === "CANCELLED",
        "r1-holder-stays-cancelled",
        `late actions changed holder to ${holder?.dbStatus}`,
      );
    }
  }

  if (s.r2.holderId === null) {
    assert(
      s.r2.buy === null,
      "r2-idle-before-setup",
      "r2 actions ran before its order existed",
    );
  } else {
    const holder = s.orders.find((order) => order.id === s.r2.holderId);
    assert(
      holder !== undefined,
      "r2-holder-tracked",
      `${s.r2.holderId} missing`,
    );
    if (!s.r2.holderExpired) {
      assert(
        holder?.dbStatus === "PENDING",
        "r2-holder-pending-before-expiry",
        `status ${holder?.dbStatus}`,
      );
      assert(
        s.r2.buy === null,
        "r2-no-race-before-expiry",
        "r2 race ran before expiry",
      );
    } else if (!s.r2.buy) {
      assert(
        holder?.dbStatus === "PENDING",
        "r2-holder-pending-until-reconcile",
        `status ${holder?.dbStatus}`,
      );
    }
    if (s.r2.buy) {
      assert(
        s.r2.buy.status === 409 && s.r2.buy.code === "INSUFFICIENT_STOCK",
        "r2-qty2-buy-refused",
        `buy ${s.r2.buy.status} ${String(s.r2.buy.code)}`,
      );
      assert(
        s.r2.buy.orderId === null,
        "r2-qty2-buy-no-order",
        "refused buy returned order",
      );
      assert(
        holder?.dbStatus === "PAID",
        "r2-paid-reconcile-settles",
        `holder status ${holder?.dbStatus}`,
      );
    }
    if (s.r2.buy) {
      assert(
        holder?.dbStatus === "PAID",
        "r2-holder-stays-paid",
        `holder status ${holder?.dbStatus}`,
      );
    }
  }

  if (s.r3a.holderId === null) {
    assert(
      s.r3a.buyers.b3 === null && s.r3a.buyers.b4 === null,
      "r3a-idle-before-setup",
      "r3a buyers ran before its order existed",
    );
  } else {
    const holder = s.orders.find((order) => order.id === s.r3a.holderId);
    assert(
      holder !== undefined,
      "r3a-holder-tracked",
      `${s.r3a.holderId} missing`,
    );
    if (!s.r3a.holderExpired) {
      assert(
        holder?.dbStatus === "PENDING",
        "r3a-holder-pending-before-expiry",
        `status ${holder?.dbStatus}`,
      );
      assert(
        s.r3a.buyers.b3 === null && s.r3a.buyers.b4 === null,
        "r3a-no-buy-before-expiry",
        "r3a buyer ran before expiry",
      );
    } else if (!(s.r3a.buyers.b3 || s.r3a.buyers.b4)) {
      assert(
        holder?.dbStatus === "PENDING",
        "r3a-holder-pending-until-race",
        `status ${holder?.dbStatus}`,
      );
    }
    const buyerEntries = [
      ["b3", s.r3a.buyers.b3],
      ["b4", s.r3a.buyers.b4],
    ] as const;
    for (const [name, outcome] of buyerEntries) {
      if (!outcome) {
        continue;
      }
      assert(
        outcome.status === 201 ||
          (outcome.status === 409 && outcome.code === "DISCOUNT_EXHAUSTED"),
        `r3a-${name}-outcome`,
        `${name} ${outcome.status} ${String(outcome.code)}`,
      );
      if (outcome.status === 201) {
        assert(
          outcome.orderId !== null,
          `r3a-${name}-order-tracked`,
          `${name} 201 without order id`,
        );
        const created = s.orders.find(
          (order) => order.id === outcome.orderId,
        );
        assert(
          created !== undefined,
          `r3a-${name}-winner-tracked`,
          `${outcome.orderId} missing`,
        );
        assert(
          created?.dbStatus === "PENDING",
          `r3a-${name}-winner-pending`,
          `${name} winner status ${created?.dbStatus}`,
        );
      } else {
        assert(
          outcome.orderId === null,
          `r3a-${name}-refused-no-order`,
          `${name} refusal returned order`,
        );
      }
    }
    if (s.r3a.buyers.b3 || s.r3a.buyers.b4) {
      assert(
        holder?.dbStatus === "CANCELLED",
        "r3a-holder-cancelled-by-reconcile",
        `holder status ${holder?.dbStatus}`,
      );
    }
    const b3 = s.r3a.buyers.b3;
    const b4 = s.r3a.buyers.b4;
    if (b3 && b4) {
      const created = [b3, b4].filter(
        (outcome) => outcome.status === 201,
      );
      const refused = [b3, b4].filter(
        (outcome) =>
          outcome.status === 409 && outcome.code === "DISCOUNT_EXHAUSTED",
      );
      assert(
        created.length === 1,
        "r3a-one-buyer-wins",
        `created ${created.length} of 2`,
      );
      assert(
        refused.length === 1,
        "r3a-one-buyer-refused-code",
        `refused ${refused.length} of 2`,
      );
      assert(
        s.codes.c.used === 1,
        "r3a-code-used-once",
        `used ${s.codes.c.used}`,
      );
    }
  }

  if (s.r3b.oldId === null) {
    assert(
      s.r3b.slots.a === null && s.r3b.slots.b === null && !s.r3b.aged,
      "r3b-idle-before-setup",
      "r3b actions ran before its order existed",
    );
  } else {
    const old = s.orders.find((order) => order.id === s.r3b.oldId);
    assert(
      old !== undefined,
      "r3b-old-tracked",
      `${s.r3b.oldId} missing`,
    );
    if (!s.r3b.aged) {
      assert(
        old?.dbStatus === "PENDING",
        "r3b-old-pending-before-age",
        `status ${old?.dbStatus}`,
      );
      assert(
        s.r3b.slots.a === null && s.r3b.slots.b === null,
        "r3b-no-replace-before-age",
        "r3b replacement ran before age",
      );
    } else if (!(s.r3b.slots.a || s.r3b.slots.b)) {
      assert(
        old?.dbStatus === "PENDING",
        "r3b-old-pending-until-replace",
        `status ${old?.dbStatus}`,
      );
    }
    const slotEntries = [
      ["a", s.r3b.slots.a],
      ["b", s.r3b.slots.b],
    ] as const;
    for (const [slot, outcome] of slotEntries) {
      if (!outcome) {
        continue;
      }
      assert(
        outcome.status === 201 ||
          (outcome.status === 409 && outcome.code === "DISCOUNT_EXHAUSTED"),
        `r3b-${slot}-outcome`,
        `${slot} ${outcome.status} ${String(outcome.code)}`,
      );
      if (outcome.status === 201) {
        assert(
          outcome.orderId !== null,
          `r3b-${slot}-order-tracked`,
          `${slot} 201 without order id`,
        );
        const created = s.orders.find(
          (order) => order.id === outcome.orderId,
        );
        assert(
          created !== undefined,
          `r3b-${slot}-winner-tracked`,
          `${outcome.orderId} missing`,
        );
        assert(
          created?.dbStatus === "PENDING",
          `r3b-${slot}-winner-pending`,
          `${slot} winner status ${created?.dbStatus}`,
        );
      } else {
        assert(
          outcome.orderId === null,
          `r3b-${slot}-refused-no-order`,
          `${slot} refusal returned order`,
        );
      }
    }
    if (s.r3b.slots.a || s.r3b.slots.b) {
      assert(
        old?.dbStatus === "CANCELLED",
        "r3b-old-released",
        `old status ${old?.dbStatus}`,
      );
      assert(
        s.r3b.oldSessionStatus === "expired",
        "r3b-old-session-closed",
        `old session ${String(s.r3b.oldSessionStatus)}`,
      );
    }
    const slotA = s.r3b.slots.a;
    const slotB = s.r3b.slots.b;
    if (slotA && slotB) {
      const created = [slotA, slotB].filter(
        (outcome) => outcome.status === 201,
      );
      const refused = [slotA, slotB].filter(
        (outcome) =>
          outcome.status === 409 && outcome.code === "DISCOUNT_EXHAUSTED",
      );
      assert(
        created.length === 1,
        "r3b-one-replacement-wins",
        `created ${created.length} of 2`,
      );
      assert(
        refused.length === 1,
        "r3b-one-replacement-refused-code",
        `refused ${refused.length} of 2`,
      );
      assert(
        s.codes.d.used === 1,
        "r3b-code-used-once",
        `used ${s.codes.d.used}`,
      );
    }
  }

  const buyerEntries4 = [
    ["h2", s.r4.buyers.h2],
    ["h3", s.r4.buyers.h3],
  ] as const;
  for (const [name, outcome] of buyerEntries4) {
    if (!outcome) {
      continue;
    }
    assert(
      outcome.status === 201,
      `r4-${name}-created`,
      `${name} ${outcome.status} ${String(outcome.code)}`,
    );
    assert(
      outcome.orderId !== null,
      `r4-${name}-order-tracked`,
      `${name} 201 without order id`,
    );
    const created = s.orders.find((order) => order.id === outcome.orderId);
    assert(
      created !== undefined,
      `r4-${name}-winner-tracked`,
      `${outcome.orderId} missing`,
    );
    assert(
      created?.dbStatus === "PENDING",
      `r4-${name}-winner-pending`,
      `${name} status ${created?.dbStatus}`,
    );
  }
  const r4Orders = s.orders.filter(
    (order) => order.variantId === s.variantIds.p4,
  );
  const r4Outcomes = [s.r4.buyers.h2, s.r4.buyers.h3].filter(Boolean).length;
  assert(
    r4Orders.length === r4Outcomes,
    "r4-one-order-per-buyer",
    `orders ${r4Orders.length} outcomes ${r4Outcomes}`,
  );
  if (s.r4.buyers.h2 && s.r4.buyers.h3) {
    assert(
      s.r4.buyers.h2.orderId !== s.r4.buyers.h3.orderId,
      "r4-distinct-orders",
      `${String(s.r4.buyers.h2.orderId)} reused`,
    );
  }
};

export default test<Act, Record<string, never>, { shop: typeof shop }>({
  id: "expiry-reconcile-races",
  maxSteps: 18,
  concurrency: 2,
  hosts: { shop },
  state: () => ({}),
  choices(w): Choice<Act>[] {
    const s = w.snapshots.shop;
    if (s.r1.holderId === null) {
      return [choice<Act>({ op: "setup1" })];
    }
    if (!s.r1.holderExpired) {
      return [choice<Act>({ op: "expire1" })];
    }
    if (s.r1.raceStarted < 2) {
      return Array.from({ length: 2 - s.r1.raceStarted }, () =>
        choice<Act>({ op: "race1" }),
      );
    }
    if (s.r1.latePaid === null) {
      return [choice<Act>({ op: "latePaid1" })];
    }
    if (s.r2.holderId === null) {
      return [choice<Act>({ op: "setup2" })];
    }
    if (!s.r2.holderExpired) {
      return [choice<Act>({ op: "expire2" })];
    }
    if (!s.r2.buy) {
      return [choice<Act>({ op: "buy2" })];
    }
    if (s.r3a.holderId === null) {
      return [choice<Act>({ op: "setup3a" })];
    }
    if (!s.r3a.holderExpired) {
      return [choice<Act>({ op: "expire3a" })];
    }
    if (s.r3a.started < 2) {
      return Array.from({ length: 2 - s.r3a.started }, () =>
        choice<Act>({ op: "buy3a" }),
      );
    }
    if (s.r3b.oldId === null) {
      return [choice<Act>({ op: "setup3b" })];
    }
    if (!s.r3b.aged) {
      return [choice<Act>({ op: "age3b" })];
    }
    if (s.r3b.started < 2) {
      return Array.from({ length: 2 - s.r3b.started }, () =>
        choice<Act>({ op: "replace3b" }),
      );
    }
    if (s.r4.started < 2) {
      return Array.from({ length: 2 - s.r4.started }, () =>
        choice<Act>({ op: "buy4" }),
      );
    }
    return [];
  },
  act(w, a) {
    w.hosts.shop.send(a);
  },
  check(w) {
    check(w.snapshots.shop);
  },
});
