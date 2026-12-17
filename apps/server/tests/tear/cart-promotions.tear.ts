import type { Choice } from "@anomaly/tear/mbt";

import { testDb } from "../tear/harness";
import { installStubs } from "../tear/stubs";

const { treaty } = await import("@elysia/eden");
const { PUBLIC_ORIGIN_HEADER } = await import("@rechop/server/client");
const { cartRouter } = await import("@rechop/server/modules/carts");
const { discountRouter } = await import("@rechop/server/modules/discounts");
const { productsRouter } = await import("@rechop/server/modules/products");
const authPlugin = await import("@rechop/server/plugins/auth.plugin");
const { stripeClient } = await import("@rechop/server/lib/stripe");
const mbt = await import("@anomaly/tear/mbt");
const { choice, host, test } = mbt;
const assert: typeof mbt.assert = mbt.assert;
const {
  createSession,
  createSessionCookie,
  createTestVariant,
  LOCALE,
  mockStripe,
  randomLowerString,
  shippingAddress,
  shopOrigin,
} = await import("../utils/helper");
const {
  cartKeyDrift,
  discountUsedDrift,
  listingDrift,
  orderDiscountDrift,
  priceListListingDrift,
} = await import("../utils/drift");
const { discountCodeTable, orderTable, priceTable, productTable } =
  await import("../../drizzle/schema");
const { and, eq, inArray } = await import("drizzle-orm");

let webhookRequest = 0;
const webhookIp = () => {
  const current = webhookRequest;
  webhookRequest += 1;
  return `198.51.${Math.floor(current / 254) % 256}.${(current % 254) + 1}`;
};

await mockStripe();
const adminCookie = await createSessionCookie(testDb);

const { spiceWorldPriceListId, spiceWorldStoreId } =
  await import("../tear/harness");

interface CartLineSnap {
  discountAmount: number;
  id: string | null;
  issue: string | null;
  quantity: number;
  totalPrice: number;
  unitPrice: number;
  variantId: string;
}

interface CartSnap {
  blockedBy: string | null;
  currency: string;
  discountAmount: number;
  discountCode: string | null;
  discountProblem: string | null;
  lines: CartLineSnap[];
  shippingAmount: number;
  subtotalAmount: number;
  totalAmount: number;
}

interface OrderSnap {
  discountAmount: number;
  discountCode: string | null;
  discountCodeId: string | null;
  id: string;
  shippingAmount: number;
  status: string;
  stripeSessionId: string;
  subtotalAmount: number;
  totalAmount: number;
  userId: string;
}

interface CheckoutOrder {
  discountAmount: number;
  discountCode: string | null;
  id: string;
  shippingAmount: number;
  stripeSessionId: string;
  subtotalAmount: number;
  totalAmount: number;
}

type RawCart = {
  lines: {
    id: string | null;
    variantId: string;
    unitPrice: number;
    quantity: number;
    totalPrice: number;
    discountAmount: number;
    issue: string | null;
  }[];
  currency: string;
  subtotalAmount: number;
  discountAmount: number;
  shippingAmount: number;
  totalAmount: number;
  blockedBy: string | null;
  discount: { code: string; problem: string | null } | null;
};

const summarizeCart = (cart: RawCart | null | undefined): CartSnap | null =>
  cart
    ? {
        lines: cart.lines.map((line) => ({
          id: line.id,
          variantId: line.variantId,
          unitPrice: line.unitPrice,
          quantity: line.quantity,
          totalPrice: line.totalPrice,
          discountAmount: line.discountAmount,
          issue: line.issue,
        })),
        currency: cart.currency,
        subtotalAmount: cart.subtotalAmount,
        discountAmount: cart.discountAmount,
        shippingAmount: cart.shippingAmount,
        totalAmount: cart.totalAmount,
        blockedBy: cart.blockedBy,
        discountCode: cart.discount?.code ?? null,
        discountProblem: cart.discount?.problem ?? null,
      }
    : null;

const checkoutOrderOf = (order: {
  id: string;
  stripeSessionId: string;
  subtotalAmount: number;
  shippingAmount: number;
  discountAmount: number;
  totalAmount: number;
  discountCode: string | null;
}): CheckoutOrder => ({
  id: order.id,
  stripeSessionId: order.stripeSessionId,
  subtotalAmount: order.subtotalAmount,
  shippingAmount: order.shippingAmount,
  discountAmount: order.discountAmount,
  totalAmount: order.totalAmount,
  discountCode: order.discountCode,
});

const errorCodeOf = (error: unknown): string | null => {
  if (!error || typeof error !== "object") {
    return null;
  }
  const value = "value" in error ? error.value : undefined;
  if (value && typeof value === "object" && "code" in value) {
    return String(value.code);
  }
  return null;
};

const statusOf = (error: unknown, fallback: number): number => {
  if (
    error &&
    typeof error === "object" &&
    "status" in error &&
    typeof error.status === "number"
  ) {
    return error.status;
  }
  return fallback;
};

type Who = "a" | "b";

type Act =
  | { op: "limitCheckout"; who: Who }
  | {
      op: "pay";
      orderId: string;
      stripeSessionId: string;
      totalAmount: number;
    }
  | { op: "priceCheckout"; expectedTotal: number; currency: string }
  | { op: "priceEdit"; price: number; version: number }
  | { op: "mutAdd"; variant: Who }
  | { op: "mutSet"; lineId: string; quantity: number }
  | { op: "mutRemove"; lineId: string };

type Reply =
  | {
      kind: "limitCheckout";
      who: Who;
      status: number;
      errorCode: string | null;
      order: CheckoutOrder | null;
    }
  | { kind: "pay"; orderId: string; status: number }
  | {
      kind: "priceCheckout";
      status: number;
      errorCode: string | null;
      expectedTotal: number;
      order: CheckoutOrder | null;
    }
  | {
      kind: "priceEdit";
      price: number;
      version: number;
      status: number;
      errorCode: string | null;
    }
  | {
      kind: "mut";
      op: string;
      status: number;
      errorCode: string | null;
      cart: CartSnap | null;
    };

interface Trial {
  admin: {
    products: ReturnType<typeof treaty<typeof productsRouter>>;
  };
  limit: {
    a: {
      userId: string;
      api: ReturnType<typeof treaty<typeof cartRouter>>;
    };
    b: {
      userId: string;
      api: ReturnType<typeof treaty<typeof cartRouter>>;
    };
    code: string;
    codeId: string;
    variantId: string;
  };
  mutate: {
    userId: string;
    api: ReturnType<typeof treaty<typeof cartRouter>>;
    variantA: string;
    variantB: string;
  };
  price: {
    userId: string;
    api: ReturnType<typeof treaty<typeof cartRouter>>;
    productId: string;
    variantId: string;
  };
  shoppers: string[];
}

interface Snap {
  limit: {
    code: string;
    codeUsed: number;
    orders: OrderSnap[];
  };
  mutate: {
    variantA: string;
    variantB: string;
    cart: CartSnap | null;
    orders: OrderSnap[];
  };
  price: {
    variantId: string;
    version: number;
    price: number;
    cart: CartSnap | null;
    orders: OrderSnap[];
  };
}

interface State {
  limitAttempted: { a: boolean; b: boolean };
  paid: string[];
  priceCheckoutTried: boolean;
  priceEditsAttempted: number;
}

const orderSnapOf = (order: {
  id: string;
  userId: string;
  status: string;
  discountCode: string | null;
  discountAmount: number;
  subtotalAmount: number;
  shippingAmount: number;
  totalAmount: number;
  discountCodeId: string | null;
  stripeSessionId: string;
}): OrderSnap => ({
  id: order.id,
  userId: order.userId,
  status: order.status,
  discountCode: order.discountCode,
  discountAmount: order.discountAmount,
  subtotalAmount: order.subtotalAmount,
  shippingAmount: order.shippingAmount,
  totalAmount: order.totalAmount,
  discountCodeId: order.discountCodeId,
  stripeSessionId: order.stripeSessionId,
});

const world = host<Trial, Act, Reply, Snap>({
  open: async () => {
    installStubs();
    const adminDiscount = treaty(discountRouter, {
      headers: { cookie: adminCookie },
    });
    const adminProducts = treaty(productsRouter, {
      headers: { cookie: adminCookie },
    });

    const [limitAVariant, priceVariant, mutVariantA, mutVariantB] =
      await Promise.all([
        createTestVariant(testDb, { price: 1000, stock: 5 }),
        createTestVariant(testDb, { price: 1000, stock: 5 }),
        createTestVariant(testDb, { price: 700, stock: 100 }),
        createTestVariant(testDb, { price: 300, stock: 100 }),
      ]);

    const limitCode = `T${randomLowerString(12).toUpperCase()}`;
    const { data: limitDiscount, error: limitDiscountError } =
      await adminDiscount.discounts.post({
        translations: [{ locale: LOCALE, name: "limited code" }],
        kind: "PERCENT",
        value: 10,
        appliesTo: "ORDER",
        codes: { code: limitCode, usageLimit: 1 },
      });
    if (limitDiscountError || !limitDiscount) {
      throw new Error(
        `failed to create limited discount: ${JSON.stringify(limitDiscountError)}`,
      );
    }
    const [limitCodeRow] = limitDiscount.codes;
    if (!limitCodeRow) {
      throw new Error("limited discount has no code");
    }

    const [limitAUser, limitBUser, priceUser, mutUser] = await Promise.all([
      createSession(testDb, "customer"),
      createSession(testDb, "customer"),
      createSession(testDb, "customer"),
      createSession(testDb, "customer"),
    ]);
    const cartApi = (cookie: string) =>
      treaty(cartRouter, {
        headers: { cookie, [PUBLIC_ORIGIN_HEADER]: shopOrigin },
      });
    const limitA = {
      userId: limitAUser.userId,
      api: cartApi(limitAUser.cookie),
    };
    const limitB = {
      userId: limitBUser.userId,
      api: cartApi(limitBUser.cookie),
    };
    const price = { userId: priceUser.userId, api: cartApi(priceUser.cookie) };
    const mutate = { userId: mutUser.userId, api: cartApi(mutUser.cookie) };

    const { data: limitACart, error: limitACartError } = await limitA.api
      .stores({ storeId: spiceWorldStoreId })
      .cart.patch(
        {
          items: { add: [{ variantId: limitAVariant.id, quantity: 1 }] },
          discountCode: limitCode,
        },
        { query: { locale: LOCALE } },
      );
    if (limitACartError || !limitACart) {
      throw new Error(
        `limitA cart setup failed: ${JSON.stringify(limitACartError)}`,
      );
    }
    if (
      limitACart.discountAmount !== 100 ||
      limitACart.totalAmount !== 1400 ||
      limitACart.discount?.problem !== null
    ) {
      throw new Error(
        `limitA cart setup unexpected: ${JSON.stringify(limitACart)}`,
      );
    }

    const { data: limitBCart, error: limitBCartError } = await limitB.api
      .stores({ storeId: spiceWorldStoreId })
      .cart.patch(
        {
          items: { add: [{ variantId: limitAVariant.id, quantity: 1 }] },
          discountCode: limitCode,
        },
        { query: { locale: LOCALE } },
      );
    if (limitBCartError || !limitBCart) {
      throw new Error(
        `limitB cart setup failed: ${JSON.stringify(limitBCartError)}`,
      );
    }
    if (
      limitBCart.discountAmount !== 100 ||
      limitBCart.totalAmount !== 1400 ||
      limitBCart.discount?.problem !== null
    ) {
      throw new Error(
        `limitB cart setup unexpected: ${JSON.stringify(limitBCart)}`,
      );
    }

    const { data: priceCart, error: priceCartError } = await price.api
      .stores({ storeId: spiceWorldStoreId })
      .cart.patch(
        { items: { add: [{ variantId: priceVariant.id, quantity: 1 }] } },
        { query: { locale: LOCALE } },
      );
    if (priceCartError || !priceCart) {
      throw new Error(
        `price cart setup failed: ${JSON.stringify(priceCartError)}`,
      );
    }
    if (priceCart.totalAmount !== 1500 || priceCart.subtotalAmount !== 1000) {
      throw new Error(
        `price cart setup unexpected: ${JSON.stringify(priceCart)}`,
      );
    }

    return {
      limit: {
        a: limitA,
        b: limitB,
        code: limitCode,
        codeId: limitCodeRow.id,
        variantId: limitAVariant.id,
      },
      price: {
        ...price,
        productId: priceVariant.productId,
        variantId: priceVariant.id,
      },
      mutate: {
        ...mutate,
        variantA: mutVariantA.id,
        variantB: mutVariantB.id,
      },
      shoppers: [limitA.userId, limitB.userId, price.userId, mutate.userId],
      admin: { products: adminProducts },
    };
  },

  act: async (app, a): Promise<Reply> => {
    if (a.op === "limitCheckout") {
      const shopper = a.who === "a" ? app.limit.a : app.limit.b;
      const { data, error } = await shopper.api.account.cart.checkout.post({
        shippingAddress,
        locale: LOCALE,
      });
      return {
        kind: "limitCheckout",
        who: a.who,
        status: statusOf(error, data ? 201 : 500),
        errorCode: errorCodeOf(error),
        order: data?.order ? checkoutOrderOf(data.order) : null,
      };
    }
    if (a.op === "pay") {
      const payload = JSON.stringify({
        id: `evt_${a.orderId}`,
        object: "event",
        type: "checkout.session.completed",
        data: {
          object: {
            mode: "payment",
            id: a.stripeSessionId,
            metadata: { orderId: a.orderId },
            payment_status: "paid",
            payment_intent: `pi_${a.orderId}`,
            amount_total: a.totalAmount,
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
      return { kind: "pay", orderId: a.orderId, status: response.status };
    }
    if (a.op === "priceCheckout") {
      const { data, error } = await app.price.api.account.cart.checkout.post({
        shippingAddress,
        locale: LOCALE,
        expected: {
          total: a.expectedTotal,
          currency: a.currency as "EUR",
        },
      });
      return {
        kind: "priceCheckout",
        status: statusOf(error, data ? 201 : 500),
        errorCode: errorCodeOf(error),
        expectedTotal: a.expectedTotal,
        order: data?.order ? checkoutOrderOf(data.order) : null,
      };
    }
    if (a.op === "priceEdit") {
      const { data, error } = await app.admin.products
        .products({ id: app.price.productId })
        .patch(
          {
            variants: {
              update: [
                {
                  id: app.price.variantId,
                  prices: {
                    update: [{ storeId: spiceWorldStoreId, amount: a.price }],
                  },
                },
              ],
            },
          },
          { headers: { "x-version": a.version } },
        );
      return {
        kind: "priceEdit",
        price: a.price,
        version: a.version,
        status: statusOf(error, data ? 200 : 500),
        errorCode: errorCodeOf(error),
      };
    }
    if (a.op === "mutAdd") {
      const variantId =
        a.variant === "a" ? app.mutate.variantA : app.mutate.variantB;
      const { data, error } = await app.mutate.api
        .stores({ storeId: spiceWorldStoreId })
        .cart.patch(
          { items: { add: [{ variantId, quantity: 1 }] } },
          { query: { locale: LOCALE } },
        );
      return {
        kind: "mut",
        op: `add-${a.variant}`,
        status: statusOf(error, data ? 200 : 500),
        errorCode: errorCodeOf(error),
        cart: summarizeCart(data),
      };
    }
    if (a.op === "mutSet") {
      const { data, error } = await app.mutate.api
        .stores({ storeId: spiceWorldStoreId })
        .cart.patch(
          { items: { set: [{ id: a.lineId, quantity: a.quantity }] } },
          { query: { locale: LOCALE } },
        );
      return {
        kind: "mut",
        op: "set",
        status: statusOf(error, data ? 200 : 500),
        errorCode: errorCodeOf(error),
        cart: summarizeCart(data),
      };
    }
    const { data, error } = await app.mutate.api
      .stores({ storeId: spiceWorldStoreId })
      .cart.patch(
        { items: { remove: [a.lineId] } },
        { query: { locale: LOCALE } },
      );
    return {
      kind: "mut",
      op: "remove",
      status: statusOf(error, data ? 200 : 500),
      errorCode: errorCodeOf(error),
      cart: summarizeCart(data),
    };
  },

  observe: async (app): Promise<Snap> => {
    const { data: priceCartData, error: priceCartError } = await app.price.api
      .stores({ storeId: spiceWorldStoreId })
      .cart.get({ query: { locale: LOCALE } });
    if (priceCartError || !priceCartData) {
      throw new Error(
        `price cart get failed: ${JSON.stringify(priceCartError)}`,
      );
    }
    const { data: mutateCartData, error: mutateCartError } =
      await app.mutate.api
        .stores({ storeId: spiceWorldStoreId })
        .cart.get({ query: { locale: LOCALE } });
    if (mutateCartError || !mutateCartData) {
      throw new Error(
        `mutate cart get failed: ${JSON.stringify(mutateCartError)}`,
      );
    }

    const orderRows = await testDb.db
      .select({
        id: orderTable.id,
        userId: orderTable.userId,
        status: orderTable.status,
        discountCode: orderTable.discountCode,
        discountAmount: orderTable.discountAmount,
        subtotalAmount: orderTable.subtotalAmount,
        shippingAmount: orderTable.shippingAmount,
        totalAmount: orderTable.totalAmount,
        discountCodeId: orderTable.discountCodeId,
        stripeSessionId: orderTable.stripeSessionId,
      })
      .from(orderTable)
      .where(inArray(orderTable.userId, app.shoppers));
    const orders = orderRows.map(orderSnapOf);

    const [limitCodeRow] = await testDb.db
      .select({ used: discountCodeTable.used })
      .from(discountCodeTable)
      .where(eq(discountCodeTable.id, app.limit.codeId));
    if (!limitCodeRow) {
      throw new Error("limited discount code row missing");
    }

    const [productRow] = await testDb.db
      .select({ version: productTable.version })
      .from(productTable)
      .where(eq(productTable.id, app.price.productId));
    if (!productRow) {
      throw new Error("price product missing");
    }
    const [priceRow] = await testDb.db
      .select({ amount: priceTable.amount })
      .from(priceTable)
      .where(
        and(
          eq(priceTable.variantId, app.price.variantId),
          eq(priceTable.priceListId, spiceWorldPriceListId),
        ),
      );
    if (!priceRow) {
      throw new Error("price row missing");
    }

    const limitUserIds = new Set([app.limit.a.userId, app.limit.b.userId]);
    return {
      limit: {
        code: app.limit.code,
        codeUsed: limitCodeRow.used,
        orders: orders.filter((order) => limitUserIds.has(order.userId)),
      },
      price: {
        variantId: app.price.variantId,
        version: productRow.version,
        price: priceRow.amount,
        cart: summarizeCart(priceCartData),
        orders: orders.filter((order) => order.userId === app.price.userId),
      },
      mutate: {
        variantA: app.mutate.variantA,
        variantB: app.mutate.variantB,
        cart: summarizeCart(mutateCartData),
        orders: orders.filter((order) => order.userId === app.mutate.userId),
      },
    };
  },

  close: () => {},
});

export default test<Act, State, { world: typeof world }>({
  id: "cart-promotions",
  maxSteps: 16,
  concurrency: 2,
  hosts: { world },
  state: () => ({
    limitAttempted: { a: false, b: false },
    paid: [],
    priceCheckoutTried: false,
    priceEditsAttempted: 0,
  }),
  choices(w): Choice<Act>[] {
    const s = w.snapshots.world;
    const st = w.state;
    const acts: Choice<Act>[] = [];

    if (!st.limitAttempted.a) {
      acts.push(choice<Act>({ op: "limitCheckout", who: "a" }, 10));
    }
    if (!st.limitAttempted.b) {
      acts.push(choice<Act>({ op: "limitCheckout", who: "b" }, 10));
    }
    for (const order of s.limit.orders) {
      if (
        order.status === "PENDING" &&
        order.discountCode === s.limit.code &&
        !st.paid.includes(order.id)
      ) {
        acts.push(
          choice<Act>(
            {
              op: "pay",
              orderId: order.id,
              stripeSessionId: order.stripeSessionId,
              totalAmount: order.totalAmount,
            },
            6,
          ),
        );
      }
    }

    if (
      !st.priceCheckoutTried &&
      s.price.cart &&
      s.price.cart.lines.length > 0
    ) {
      acts.push(
        choice<Act>(
          {
            op: "priceCheckout",
            expectedTotal: s.price.cart.totalAmount,
            currency: s.price.cart.currency,
          },
          10,
        ),
      );
    }
    if (st.priceEditsAttempted < 2) {
      const first = s.price.price === 1500 ? 1800 : 1500;
      const second = s.price.price === 1800 ? 1500 : 1800;
      acts.push(
        choice<Act>(
          { op: "priceEdit", price: first, version: s.price.version },
          5,
        ),
      );
      acts.push(
        choice<Act>(
          { op: "priceEdit", price: second, version: s.price.version },
          5,
        ),
      );
    }

    if (s.mutate.cart) {
      acts.push(choice<Act>({ op: "mutAdd", variant: "a" }, 4));
      acts.push(choice<Act>({ op: "mutAdd", variant: "b" }, 4));
      for (const line of s.mutate.cart.lines) {
        if (line.id) {
          const nextQuantity = line.quantity === 1 ? 3 : 1;
          acts.push(
            choice<Act>(
              { op: "mutSet", lineId: line.id, quantity: nextQuantity },
              3,
            ),
          );
          acts.push(choice<Act>({ op: "mutRemove", lineId: line.id }, 3));
        }
      }
    }
    return acts;
  },
  act(w, a) {
    if (a.op === "limitCheckout") {
      w.state.limitAttempted[a.who] = true;
    } else if (a.op === "pay") {
      w.state.paid.push(a.orderId);
    } else if (a.op === "priceCheckout") {
      w.state.priceCheckoutTried = true;
    } else if (a.op === "priceEdit") {
      w.state.priceEditsAttempted += 1;
    }
    w.hosts.world.send(a);
  },
  reply(w, sent, raw) {
    const a = sent.action as Act;
    const r = raw as Reply;
    if (r.kind === "limitCheckout") {
      if (r.status === 201) {
        assert(
          r.order !== null,
          "limit-checkout-success-order",
          "a 201 checkout must return an order",
        );
        const order = r.order as CheckoutOrder;
        assert(
          order.discountCode === w.snapshots.world.limit.code,
          "limit-checkout-success-code",
          `order code ${order.discountCode} is not ${w.snapshots.world.limit.code}`,
        );
        assert(
          order.subtotalAmount === 1000 &&
            order.discountAmount === 100 &&
            order.shippingAmount === 500 &&
            order.totalAmount === 1400,
          "limit-checkout-success-amounts",
          JSON.stringify(order),
        );
        assert(
          order.totalAmount ===
            order.subtotalAmount - order.discountAmount + order.shippingAmount,
          "limit-checkout-success-total-formula",
          JSON.stringify(order),
        );
      } else {
        assert(
          r.status === 409,
          "limit-checkout-refused-status",
          `unexpected status ${r.status} (${r.errorCode})`,
        );
        assert(
          r.errorCode === "DISCOUNT_EXHAUSTED",
          "limit-checkout-refused-code",
          `unexpected error ${r.errorCode}`,
        );
      }
    } else if (r.kind === "pay") {
      assert(
        r.status === 200,
        "pay-webhook-status",
        `webhook answered ${r.status}`,
      );
    } else if (r.kind === "priceCheckout") {
      if (r.status === 201) {
        assert(
          r.order !== null,
          "price-checkout-success-order",
          "a 201 checkout must return an order",
        );
        const order = r.order as CheckoutOrder;
        assert(
          order.totalAmount === r.expectedTotal,
          "price-checkout-success-total",
          `order ${order.totalAmount} != expected ${r.expectedTotal}`,
        );
        assert(
          order.shippingAmount === 500 &&
            order.discountAmount === 0 &&
            order.subtotalAmount === order.totalAmount - 500,
          "price-checkout-success-amounts",
          JSON.stringify(order),
        );
        assert(
          order.totalAmount ===
            order.subtotalAmount - order.discountAmount + order.shippingAmount,
          "price-checkout-success-total-formula",
          JSON.stringify(order),
        );
      } else {
        assert(
          r.status === 409,
          "price-checkout-refused-status",
          `unexpected status ${r.status} (${r.errorCode})`,
        );
        assert(
          r.errorCode === "PRICE_CHANGED",
          "price-checkout-refused-code",
          `unexpected error ${r.errorCode}`,
        );
      }
    } else if (r.kind === "priceEdit") {
      if (r.errorCode === null) {
        assert(
          r.status === 200,
          "price-edit-status",
          `successful edit answered ${r.status}`,
        );
      } else {
        assert(
          r.status === 409 && r.errorCode === "VERSION_CONFLICT",
          "price-edit-conflict-status",
          `unexpected edit failure ${r.status} ${r.errorCode}`,
        );
      }
    } else if (r.kind === "mut") {
      if (a.op === "mutAdd") {
        assert(
          r.errorCode === null,
          "mut-add-accepted",
          `add failed: ${r.errorCode}`,
        );
      } else if (r.errorCode !== null) {
        assert(
          r.status === 422 && r.errorCode === "PATCH_REJECTED",
          "mut-set-remove-error",
          `unexpected failure ${r.status} ${r.errorCode}`,
        );
      }
      if (r.errorCode === null) {
        assert(
          r.cart !== null,
          "mut-reply-cart-readable",
          "successful patch must return a cart",
        );
        const cart = r.cart as CartSnap;
        assert(
          cart.totalAmount ===
            cart.subtotalAmount - cart.discountAmount + cart.shippingAmount,
          "mut-reply-total-formula",
          JSON.stringify(cart),
        );
        assert(
          cart.subtotalAmount ===
            cart.lines.reduce((sum, line) => sum + line.totalPrice, 0),
          "mut-reply-subtotal",
          JSON.stringify(cart),
        );
        for (const line of cart.lines) {
          assert(
            line.totalPrice === line.unitPrice * line.quantity,
            "mut-reply-line-formula",
            JSON.stringify(line),
          );
        }
      }
    }
  },
  async check(w) {
    const [discountUsed, orderDiscount, cartKey, listing, priceListListing] =
      await Promise.all([
        discountUsedDrift(testDb),
        orderDiscountDrift(testDb),
        cartKeyDrift(testDb),
        listingDrift(testDb),
        priceListListingDrift(testDb),
      ]);
    assert(
      discountUsed.length === 0,
      "discount-used-drift",
      JSON.stringify(discountUsed),
    );
    assert(
      orderDiscount.length === 0,
      "order-discount-drift",
      JSON.stringify(orderDiscount),
    );
    assert(cartKey.length === 0, "cart-key-drift", JSON.stringify(cartKey));
    assert(listing.length === 0, "listing-drift", JSON.stringify(listing));
    assert(
      priceListListing.length === 0,
      "price-list-listing-drift",
      JSON.stringify(priceListListing),
    );

    const s = w.snapshots.world;
    const st = w.state;

    assert(
      s.limit.codeUsed >= 0 && s.limit.codeUsed <= 1,
      "limit-code-used-bounded",
      `used ${s.limit.codeUsed}`,
    );
    assert(
      s.limit.orders.length <= 1,
      "limit-at-most-one-order",
      `orders ${JSON.stringify(s.limit.orders)}`,
    );
    const redeemed = s.limit.orders.filter(
      (order) => order.status !== "CANCELLED",
    ).length;
    assert(
      s.limit.codeUsed === redeemed,
      "limit-code-used-matches-orders",
      `used ${s.limit.codeUsed} vs orders ${redeemed}`,
    );
    for (const order of s.limit.orders) {
      assert(
        order.discountCode === s.limit.code &&
          order.discountAmount === 100 &&
          order.subtotalAmount === 1000 &&
          order.shippingAmount === 500 &&
          order.totalAmount === 1400,
        "limit-order-amounts",
        JSON.stringify(order),
      );
      assert(
        order.totalAmount ===
          order.subtotalAmount - order.discountAmount + order.shippingAmount,
        "limit-order-total-formula",
        JSON.stringify(order),
      );
      if (st.paid.includes(order.id)) {
        assert(
          order.status === "PAID",
          "limit-paid-order-status",
          `order ${order.id} is ${order.status}`,
        );
      }
    }

    assert(s.price.cart !== null, "price-cart-readable");
    const priceCart = s.price.cart as CartSnap;
    assert(
      priceCart.totalAmount ===
        priceCart.subtotalAmount -
          priceCart.discountAmount +
          priceCart.shippingAmount,
      "price-cart-total-formula",
      JSON.stringify(priceCart),
    );
    assert(
      priceCart.subtotalAmount ===
        priceCart.lines.reduce((sum, line) => sum + line.totalPrice, 0),
      "price-cart-subtotal",
      JSON.stringify(priceCart),
    );
    assert(
      priceCart.subtotalAmount >= 0 &&
        priceCart.discountAmount >= 0 &&
        priceCart.shippingAmount >= 0 &&
        priceCart.totalAmount >= 0,
      "price-cart-non-negative",
      JSON.stringify(priceCart),
    );
    assert(
      priceCart.lines.every(
        (line) =>
          line.quantity >= 1 &&
          line.unitPrice >= 0 &&
          line.totalPrice === line.unitPrice * line.quantity &&
          line.variantId === s.price.variantId,
      ),
      "price-cart-lines",
      JSON.stringify(priceCart.lines),
    );
    assert(
      priceCart.lines.every((line) => line.unitPrice === s.price.price),
      "price-cart-follows-product",
      `price ${s.price.price} cart ${JSON.stringify(priceCart.lines)}`,
    );
    assert(s.price.version >= 1, "price-version-positive");
    assert(s.price.price > 0, "price-positive");
    assert(
      s.price.orders.length <= 2,
      "price-at-most-two-orders",
      JSON.stringify(s.price.orders),
    );
    for (const order of s.price.orders) {
      assert(
        order.discountCode === null && order.discountAmount === 0,
        "price-order-no-discount",
        JSON.stringify(order),
      );
      assert(
        order.shippingAmount === 500 && order.subtotalAmount >= 1000,
        "price-order-shipping",
        JSON.stringify(order),
      );
      assert(
        order.totalAmount ===
          order.subtotalAmount - order.discountAmount + order.shippingAmount,
        "price-order-total-formula",
        JSON.stringify(order),
      );
    }

    assert(s.mutate.cart !== null, "mutate-cart-readable");
    const mutCart = s.mutate.cart as CartSnap;
    assert(
      mutCart.totalAmount ===
        mutCart.subtotalAmount -
          mutCart.discountAmount +
          mutCart.shippingAmount,
      "mutate-cart-total-formula",
      JSON.stringify(mutCart),
    );
    assert(
      mutCart.subtotalAmount ===
        mutCart.lines.reduce((sum, line) => sum + line.totalPrice, 0),
      "mutate-cart-subtotal",
      JSON.stringify(mutCart),
    );
    assert(
      mutCart.subtotalAmount >= 0 &&
        mutCart.discountAmount >= 0 &&
        mutCart.shippingAmount >= 0 &&
        mutCart.totalAmount >= 0,
      "mutate-cart-non-negative",
      JSON.stringify(mutCart),
    );
    assert(
      mutCart.lines.every(
        (line) =>
          line.id !== null &&
          line.quantity >= 1 &&
          line.unitPrice >= 0 &&
          line.totalPrice === line.unitPrice * line.quantity &&
          line.discountAmount === 0 &&
          line.issue === null &&
          (line.variantId === s.mutate.variantA
            ? line.unitPrice === 700
            : line.variantId === s.mutate.variantB && line.unitPrice === 300),
      ),
      "mutate-cart-lines",
      JSON.stringify(mutCart.lines),
    );
    assert(
      new Set(mutCart.lines.map((line) => line.variantId)).size ===
        mutCart.lines.length,
      "mutate-cart-distinct-variants",
      JSON.stringify(mutCart.lines),
    );
    assert(
      mutCart.discountCode === null && mutCart.discountAmount === 0,
      "mutate-cart-no-discount",
      JSON.stringify(mutCart),
    );
    assert(
      s.mutate.orders.length === 0,
      "mutate-no-orders",
      JSON.stringify(s.mutate.orders),
    );
  },
});
