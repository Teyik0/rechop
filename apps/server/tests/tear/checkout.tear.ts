import type {
  CheckWorld,
  Choice,
  DeepReadonly,
  World,
} from "@anomaly/tear/mbt";
import { assert, choice, expect, host, test } from "@anomaly/tear/mbt";
import type * as OrderModel from "@rechop/server/modules/orders/model";

import { newShopper, query, spiceWorldMerchant } from "./clients";
import {
  fillCart,
  newDiscount,
  newShop,
  newSingle,
  percentOff,
  uniqueName,
} from "./fixtures";
import type { Outcome } from "./invariants";
import {
  assertNoDrift,
  assertOneWinner,
  codeOf,
  driftBaseline,
  readDrifts,
} from "./invariants";
import { expireWebhook, payWebhook } from "./orders";

const { FR_SHIPPING, shippingAddress } = await import("../utils/helper");
const { FIRST_ORDER_NUMBER } =
  await import("@rechop/server/modules/orders/constants");

const PRICE = 1000;
const SHIPPING = FR_SHIPPING[0]?.amount;
const OPEN: readonly string[] = ["PENDING", "PAID"];
// A cancel loses to Stripe completing the session, to its webhook, or to another cancel.
const CANCEL_LOST: readonly string[] = [
  "ORDER_ALREADY_PAID",
  "ORDER_REQUIRES_REFUND",
  "INVALID_STATUS_TRANSITION",
];

type Order = Pick<
  OrderModel.orderResult,
  "id" | "stripeSessionId" | "totalAmount" | "number" | "status"
>;
type Expected = NonNullable<OrderModel.checkoutBody["expected"]>;
type Act =
  | { op: "checkout"; buyer: 0 | 1; expected?: Expected }
  | { op: "pay" | "expire"; order: Order }
  | { op: "cancel"; orderId: string }
  | { op: "reprice"; amount: number; version: number };
interface Reply extends Outcome {
  op: Act["op"];
  orderId: string | null;
  placed: OrderModel.shopperOrder | null;
}

interface Snap {
  carts: { expected: Expected; lines: number }[];
  codeUsed: number;
  drifts: Record<string, string>;
  left: number;
  orders: Order[];
  price: number | null;
  reserved: number;
  version: number;
}

interface State {
  /** The replies of this step's round, and what the shop held before it. */
  round: {
    step: number;
    before: Pick<Snap, "left" | "codeUsed">;
    replies: Omit<Reply, "placed">[];
  };
  /** What an accepted pay, cancel or expire made of each order. */
  settled: Record<string, "PAID" | "CANCELLED">;
}
type Hosts = { shop: ReturnType<typeof shopHost> };

/** A shop selling one variant, a single-use code if asked, two buyers with it in cart. */
const openShop = async (o: { stock: number; code: boolean }) => {
  const { api } = await spiceWorldMerchant();
  const shop = await newShop(api);
  const item = await newSingle(api, {
    prices: { [shop.id]: PRICE },
    quantity: o.stock,
  });
  const code = uniqueName("ten", "-").toUpperCase();
  const discount = o.code
    ? await newDiscount(
        api,
        percentOff(10, { code, usageLimit: 1, storeIds: [shop.id] }),
      )
    : null;
  const buyers = [await newShopper(shop), await newShopper(shop)] as const;
  const items = [{ variantId: item.variantId, quantity: 1 }];
  await Promise.all(
    buyers.map((shopper) =>
      fillCart(shopper, items, discount ? code : undefined),
    ),
  );
  const offered = discount && { id: discount.id, code };
  const baseline = await driftBaseline();
  return { api, baseline, buyers, code: offered, item, shop };
};

const shopHost = (o: { stock: number; code: boolean }) =>
  host<Awaited<ReturnType<typeof openShop>>, Act, Reply, Snap>({
    open: () => openShop(o),
    async act(app, a) {
      const none = { orderId: null, code: null, placed: null };
      if (a.op === "checkout") {
        const { data, error, status } = await app.buyers[a.buyer].checkout.post(
          { shippingAddress, expected: a.expected },
          query,
        );
        const order = data?.order;
        return {
          ...none,
          op: a.op,
          status,
          code: codeOf(error),
          orderId: order?.id ?? null,
          placed: order ?? null,
        };
      }
      if (a.op === "cancel") {
        const { error, status } = await app.api
          .orders({ id: a.orderId })
          .status.patch({ status: "CANCELLED" });
        const code = codeOf(error);
        return { ...none, op: a.op, orderId: a.orderId, status, code };
      }
      if (a.op === "reprice") {
        const prices = { update: [{ storeId: app.shop.id, amount: a.amount }] };
        const { error, status } = await app.api
          .products({ id: app.item.productId })
          .patch(
            { variants: { update: [{ id: app.item.variantId, prices }] } },
            { headers: { "x-version": a.version } },
          );
        return { ...none, op: a.op, status, code: codeOf(error) };
      }
      const sent = a.op === "pay" ? payWebhook : expireWebhook;
      const status = await sent(a.order);
      return { ...none, op: a.op, orderId: a.order.id, status };
    },
    async observe(app) {
      const [stock, product, orders, discount, ...carts] = await Promise.all([
        app.api.inventories({ id: app.item.inventoryId }).get(),
        app.api.products({ id: app.item.productId }).get(query),
        app.api.orders.get({ query: { storeId: app.shop.id, take: 100 } }),
        app.code && app.api.discounts({ id: app.code.id }).get(),
        ...app.buyers.map((shopper) => shopper.cart.get(query)),
      ]);
      assert(stock.data, "read-stock", JSON.stringify(stock.error?.value));
      assert(
        product.data,
        "read-product",
        JSON.stringify(product.error?.value),
      );
      assert(orders.data, "read-orders", JSON.stringify(orders.error?.value));
      return {
        left: stock.data.quantity,
        reserved: stock.data.reserved,
        price: product.data.variants[0]?.prices[app.shop.id] ?? null,
        version: product.data.version,
        codeUsed: discount?.data?.codes[0]?.used ?? 0,
        orders: orders.data.map(
          ({ id, stripeSessionId, totalAmount, number, status }) => ({
            id,
            stripeSessionId,
            totalAmount,
            number,
            status,
          }),
        ),
        carts: carts.map(({ data, error }) => {
          assert(data, "read-cart", JSON.stringify(error?.value));
          return {
            lines: data.lines.length,
            expected: { total: data.totalAmount, currency: data.currency },
          };
        }),
        drifts: await readDrifts(app.baseline),
      };
    },
  });

const state = (): State => ({
  round: { step: 0, before: { left: 0, codeUsed: 0 }, replies: [] },
  settled: {},
});
const buyer = (index: number) => (index === 0 ? 0 : 1);

/** Each buyer with a cart checks out, as one more step of a held order settles it. */
const choices = (s: Snap, expected: boolean): Choice<Act>[] => [
  ...s.carts.flatMap((cart, index) =>
    cart.lines
      ? [
          choice<Act>({
            op: "checkout",
            buyer: buyer(index),
            expected: expected ? cart.expected : undefined,
          }),
        ]
      : [],
  ),
  ...s.orders.flatMap((order) =>
    order.status === "PENDING"
      ? [
          choice<Act>({ op: "pay", order }),
          choice<Act>({ op: "cancel", orderId: order.id }),
          choice<Act>({ op: "expire", order }),
        ]
      : [],
  ),
];

/** Sends the action, keeping what the shop held before the round it starts. */
const send = (w: World<State, Hosts>, a: Act) => {
  const { left, codeUsed } = w.snapshots.shop;
  if (w.state.round.step !== w.step) {
    w.state.round = { step: w.step, before: { left, codeUsed }, replies: [] };
  }
  w.hosts.shop.send(a);
};

/** Asserts what any reply of a step of an order allows, and keeps it for check. */
const record = (w: { state: State }, r: Reply) => {
  const { placed, ...outcome } = r;
  w.state.round.replies.push(outcome);
  if (r.op === "pay" || r.op === "expire") {
    assert(
      r.status === 200 || r.status === null,
      `${r.op}-outcome`,
      JSON.stringify(r),
    );
  }
  if (r.op === "cancel") {
    const lost = r.status === 409 && CANCEL_LOST.includes(r.code ?? "");
    assert(r.status === 200 || lost, "cancel-outcome", JSON.stringify(r));
  }
  if (r.orderId && r.status === 200 && r.op !== "reprice") {
    w.state.settled[r.orderId] = r.op === "pay" ? "PAID" : "CANCELLED";
  }
  if (placed) {
    const { subtotalAmount, discountAmount, shippingAmount, totalAmount } =
      placed;
    expect(totalAmount, "checkout-total-adds-up").toEqual(
      subtotalAmount - discountAmount + shippingAmount,
    );
  }
};

/** What every step keeps, whatever the round did; returns the round's replies. */
const checkOrders = (w: CheckWorld<DeepReadonly<State>, Hosts>) => {
  const { drifts, orders } = w.snapshots.shop;
  assertNoDrift(drifts);
  expect(
    orders.map(({ number }) => number).toSorted((a, b) => a - b),
    "order-numbers-contiguous",
  ).toEqual(orders.map((_, index) => FIRST_ORDER_NUMBER + index));
  for (const { id, status } of orders) {
    const settled = w.state.settled[id];
    assert(
      !settled || settled === status,
      "settled-orders-stay",
      `${id} ${settled} is now ${status}`,
    );
  }
  const round = w.state.round.step === w.step ? w.state.round.replies : [];
  for (const { orderId } of round) {
    const on = (...ops: Act["op"][]) =>
      round.filter((r) => r.orderId === orderId && ops.includes(r.op)).length;
    if (on("pay") && on("cancel", "expire")) {
      w.collect("pay-cancel-race");
    }
    if (on("cancel", "expire") === 2) {
      w.collect("double-cancel");
    }
  }
  return round;
};

export default test<Act, State, Hosts>({
  id: "checkout-holds",
  description:
    "Last unit to one buyer; a held order is paid or cancelled once.",
  maxSteps: 10,
  concurrency: 2,
  cover: { "last-unit-race": 10, "pay-cancel-race": 10, "double-cancel": 5 },
  hosts: { shop: shopHost({ stock: 1, code: false }) },
  state,
  choices: (w) => choices(w.snapshots.shop, false),
  act: send,
  reply(w, _sent, raw) {
    const r = raw as Reply;
    record(w, r);
    if (r.op === "checkout") {
      assert(
        (r.status === 201 &&
          r.placed?.subtotalAmount === PRICE &&
          r.placed.shippingAmount === SHIPPING) ||
          (r.status === 409 && r.code === "INSUFFICIENT_STOCK"),
        "checkout-outcome",
        JSON.stringify(r),
      );
    }
  },
  check(w) {
    const round = checkOrders(w);
    const { left, reserved, orders } = w.snapshots.shop;
    const open = orders.filter(({ status }) => OPEN.includes(status)).length;
    expect({ left, reserved }, "stock-held-by-open-orders").toEqual({
      left: 1 - open,
      reserved: open,
    });
    const checkouts = round.filter(({ op }) => op === "checkout");
    if (checkouts.length === 2 && w.state.round.before.left === 1) {
      w.collect("last-unit-race");
      assertOneWinner(
        checkouts,
        { status: 409, code: "INSUFFICIENT_STOCK" },
        "last-unit-one-winner",
      );
    }
  },
});

export const offers = test<Act, State, Hosts>({
  id: "checkout-offers",
  description:
    "A single-use code to one order; checkout charges what was seen.",
  // A customer may try codes 10 times a minute: the cart patch and 8 checkouts stay under it.
  maxSteps: 8,
  concurrency: 2,
  cover: { "code-race": 10, "expected-vs-reprice": 10, "price-changed": 5 },
  hosts: { shop: shopHost({ stock: 5, code: true }) },
  state,
  choices: ({ snapshots: { shop } }) => [
    ...choices(shop, true),
    choice<Act>({
      op: "reprice",
      amount: shop.price === PRICE ? PRICE + 200 : PRICE,
      version: shop.version,
    }),
  ],
  act: send,
  reply(w, sent, raw) {
    const r = raw as Reply;
    record(w, r);
    if (sent.action.op === "checkout") {
      const seen = sent.action.expected?.total;
      assert(
        (r.status === 201 &&
          r.placed !== null &&
          r.placed.totalAmount === seen &&
          r.placed.discountCode === w.apps.shop.code?.code) ||
          // EXHAUSTED: another order holds the code, the buyer's own pending one included.
          (r.status === 409 &&
            (r.code === "PRICE_CHANGED" || r.code === "DISCOUNT_EXHAUSTED")),
        "checkout-outcome",
        JSON.stringify({ seen, ...r }),
      );
    }
  },
  check(w) {
    const round = checkOrders(w);
    const { codeUsed, orders } = w.snapshots.shop;
    const open = orders.filter(({ status }) => OPEN.includes(status)).length;
    expect(codeUsed, "code-used-by-open-orders").toEqual(open);
    assert(codeUsed <= 1, "code-used-once", JSON.stringify(orders));
    const checkouts = round.filter(({ op }) => op === "checkout");
    const reprices = round.filter(({ op }) => op === "reprice");
    if (reprices.length) {
      assertOneWinner(
        reprices,
        { status: 409, code: "VERSION_CONFLICT" },
        "reprice-one-winner",
      );
    }
    if (checkouts.length && reprices.length) {
      w.collect("expected-vs-reprice");
    }
    if (checkouts.some(({ code }) => code === "PRICE_CHANGED")) {
      w.collect("price-changed");
    }
    if (checkouts.length === 2 && w.state.round.before.codeUsed === 0) {
      w.collect("code-race");
      assertOneWinner(
        checkouts,
        { status: 409, code: "DISCOUNT_EXHAUSTED" },
        "code-one-winner",
      );
    }
  },
});
