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
  onePerCustomer,
  OVERLAPPED,
  readDrifts,
} from "./invariants";
import type { SeenOrder, StripeEvent } from "./orders";
import {
  CANCEL_LOST,
  customerPays,
  seenOrder,
  sessionExpires,
  whileClosing,
} from "./orders";
import type { Round } from "./rounds";
import { newRound, roundOf, startRound } from "./rounds";

const { FR_SHIPPING, delivery } = await import("../utils/helper");

const FIRST_NUMBER = 1001;
const PRICE = 1000;
const SHIPPING = FR_SHIPPING[0]?.amount;
const OPEN: readonly string[] = ["PENDING", "PAID"];

type Expected = NonNullable<OrderModel.checkoutBody["expected"]>;
type Act =
  | { op: "checkout"; buyer: number; expected?: Expected }
  | { op: "pay" | "expire"; order: SeenOrder }
  | {
      op: "cancel";
      order: SeenOrder;
      paid: "beforeExpire" | "afterExpire" | null;
    }
  | { op: "reprice"; amount: number; version: number };
interface Reply extends Outcome {
  amount: number | null;
  buyer: number | null;
  event: StripeEvent | null;
  op: Act["op"];
  orderId: string | null;
  placed: OrderModel.shopperOrder | null;
}

interface Snap {
  carts: { expected: Expected; free: boolean }[];
  codeUsed: number;
  drifts: Record<string, string>;
  left: number;
  orders: SeenOrder[];
  price: number | null;
  reserved: number;
  version: number;
}

interface State {
  round: Round<Omit<Reply, "placed">, Snap>;
  settled: Record<string, StripeEvent["is"]>;
}
type Hosts = { shop: ReturnType<typeof shopHost> };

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
  const buyers = await Promise.all([1, 2, 3, 4].map(() => newShopper(shop)));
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
      const none = {
        amount: null,
        buyer: null,
        code: null,
        event: null,
        orderId: null,
        placed: null,
      };
      if (a.op === "checkout") {
        const buyer = app.buyers[a.buyer];
        assert(buyer, "buyer-known", `${a.buyer}`);
        const body = { delivery, expected: a.expected };
        const { data, error, status } = await buyer.checkout.post(body, query);
        const placed = data?.order ?? null;
        const orderId = placed?.id ?? null;
        const code = codeOf(error);
        const on = { ...none, op: a.op, buyer: a.buyer };
        return { ...on, status, code, orderId, placed };
      }
      if (a.op === "reprice") {
        const prices = { update: [{ storeId: app.shop.id, amount: a.amount }] };
        const { error, status } = await app.api
          .products({ id: app.item.productId })
          .patch(
            { variants: { update: [{ id: app.item.variantId, prices }] } },
            { headers: { "x-version": a.version } },
          );
        const { amount } = a;
        return { ...none, op: a.op, amount, status, code: codeOf(error) };
      }
      const { order } = a;
      const on = { ...none, op: a.op, orderId: order.id };
      if (a.op !== "cancel") {
        const happens = a.op === "pay" ? customerPays : sessionExpires;
        const event = await happens(order);
        return { ...on, event, status: event.status };
      }
      const cancel = () =>
        app.api.orders({ id: order.id }).status.patch({ status: "CANCELLED" });
      const { reply, rival } = a.paid
        ? await whileClosing(order, a.paid, cancel, () => customerPays(order))
        : { reply: await cancel(), rival: null };
      const { error, status } = reply;
      return { ...on, event: rival, status, code: codeOf(error) };
    },
    async observe(app) {
      const [stock, product, orders, discount, ...carts] = await Promise.all([
        app.api.inventories({ id: app.item.inventoryId }).get(),
        app.api.products({ id: app.item.productId }).get(query),
        app.api.orders.get({ query: { storeId: app.shop.id, take: 100 } }),
        app.code && app.api.discounts({ id: app.code.id }).get(),
        ...app.buyers.map((shopper) =>
          shopper.cart.quote.post(shopper.basket, query),
        ),
      ]);
      assert(stock.data, "read-stock", JSON.stringify(stock.error?.value));
      assert(product.data, "read-product", `${product.status}`);
      assert(orders.data, "read-orders", JSON.stringify(orders.error?.value));
      return {
        left: stock.data.quantity,
        reserved: stock.data.reserved,
        price: product.data.variants[0]?.prices[app.shop.id] ?? null,
        version: product.data.version,
        codeUsed: discount?.data?.codes[0]?.used ?? 0,
        orders: orders.data.map(seenOrder),
        carts: carts.map(({ data, error }, index) => {
          assert(data, "read-cart", JSON.stringify(error?.value));
          const { email } = app.buyers[index] ?? {};
          const own = orders.data.filter((r) => r.customer.email === email);
          return {
            free: own.every(({ status }) => status === "CANCELLED"),
            expected: { total: data.totalAmount, currency: data.currency },
          };
        }),
        drifts: await readDrifts(app.baseline),
      };
    },
  });

const SHORT = { status: 409, code: "INSUFFICIENT_STOCK" };
const EXHAUSTED = { status: 409, code: "DISCOUNT_EXHAUSTED" };
const refusedWith = (r: Outcome, ...codes: string[]) =>
  r.status === 409 && codes.includes(r.code ?? "");
const state = (): State => ({ round: newRound(), settled: {} });
const checkouts = ({ carts }: Snap, seen: boolean): Choice<Act>[] =>
  carts.flatMap(({ expected, free }, buyer) => {
    const act = { op: "checkout" as const, buyer };
    return free
      ? [choice<Act>(seen ? { ...act, expected } : act, seen ? 2 : 1)]
      : [];
  });

const endings = ({ orders }: Snap): Choice<Act>[] =>
  orders.flatMap((order) =>
    order.status === "PENDING"
      ? [
          choice<Act>({ op: "pay", order }, 2),
          choice<Act>({ op: "expire", order }, 2),
          choice<Act>({ op: "cancel", order, paid: null }, 2),
          choice<Act>({ op: "cancel", order, paid: "beforeExpire" }, 2),
          choice<Act>({ op: "cancel", order, paid: "afterExpire" }, 3),
        ]
      : [],
  );

const isPaid = ({ orders }: Snap) =>
  orders.some(({ status }) => status === "PAID");

const act = (w: World<State, Hosts>, a: Act) => {
  startRound(w, w.snapshots.shop);
  w.hosts.shop.send(a);
};

const record = (w: { state: State }, r: Reply) => {
  const { placed, ...outcome } = r;
  w.state.round.replies.push(outcome);
  const settle = (is: StripeEvent["is"]) => {
    const was = w.state.settled[r.orderId ?? ""] ?? is;
    assert(was === is, "order-settled-once", `${was} ${JSON.stringify(r)}`);
    w.state.settled[r.orderId ?? ""] = is;
  };
  if (r.event) {
    const { is, status } = r.event;
    const late = r.op === "expire" && status === null;
    assert(status === 200 || late, "event-outcome", JSON.stringify(r));
    if (status === 200) {
      settle(is);
    }
  }
  if (r.op === "cancel") {
    const lost = r.status === 409 && CANCEL_LOST.includes(r.code ?? "");
    assert(r.status === 200 || lost, "cancel-outcome", JSON.stringify(r));
    if (r.status === 200) {
      settle("CANCELLED");
    }
  }
  if (placed) {
    const { subtotalAmount, discountAmount, shippingAmount, totalAmount } =
      placed;
    expect(totalAmount, "checkout-total-adds-up").toEqual(
      subtotalAmount - discountAmount + shippingAmount,
    );
  }
};

const checkOrders = (w: CheckWorld<DeepReadonly<State>, Hosts>) => {
  const { drifts, orders } = w.snapshots.shop;
  assertNoDrift(drifts);
  expect(
    orders.map(({ number }) => number).toSorted((a, b) => a - b),
    "order-numbers-contiguous",
  ).toEqual(orders.map((_, index) => FIRST_NUMBER + index));
  for (const { id, status } of orders) {
    const settled = w.state.settled[id];
    assert(
      !settled || settled === status,
      "settled-orders-stay",
      `${id} ${settled} is now ${status}`,
    );
  }
  const round = roundOf(w);
  for (const { id } of orders) {
    const on = round.replies.filter(({ orderId }) => orderId === id);
    const cancels = on.filter(({ op }) => op === "cancel");
    const sent = on.filter(({ event }) => event?.status === 200);
    const paid = sent.some(({ event }) => event?.is === "PAID");
    if (paid && cancels.some(({ code }) => code === "ORDER_ALREADY_PAID")) {
      w.collect("pay-beats-cancel");
    }
    if (cancels.some((r) => r.status === 200 && r.event?.status === 200)) {
      w.collect("cancel-beats-pay");
    }
    if (cancels.length === 2 || (cancels[0] && sent.length && !paid)) {
      w.collect("double-cancel");
    }
  }
  return round;
};

export default test<Act, State, Hosts>({
  id: "checkout-holds",
  description: "One buyer per unit; an order is paid or cancelled once.",
  maxSteps: 10,
  concurrency: 2,
  cover: {
    "last-unit-race": 10,
    "pay-beats-cancel": 10,
    "cancel-beats-pay": 10,
    "double-cancel": 10,
  },
  hosts: { shop: shopHost({ stock: 1, code: false }) },
  state,
  choices: ({ snapshots: { shop } }) =>
    isPaid(shop) ? [] : [...checkouts(shop, false), ...endings(shop)],
  act,
  reply(w, _sent, raw) {
    const r = raw as Reply;
    record(w, r);
    if (r.op === "checkout") {
      assert(
        (r.status === 201 &&
          r.placed?.subtotalAmount === PRICE &&
          r.placed.shippingAmount === SHIPPING) ||
          refusedWith(r, SHORT.code, OVERLAPPED),
        "checkout-outcome",
        JSON.stringify(r),
      );
    }
  },
  check(w) {
    const { before, of } = checkOrders(w);
    const { left, reserved, orders } = w.snapshots.shop;
    const buys = onePerCustomer(of("checkout"), ({ buyer }) => buyer);
    const open = orders.filter(({ status }) => OPEN.includes(status)).length;
    expect({ left, reserved }, "stock-held-by-open-orders").toEqual({
      left: 1 - open,
      reserved: open,
    });
    if (buys.length === 2 && before?.left === 1) {
      w.collect("last-unit-race");
      assertOneWinner(buys, SHORT, "last-unit-one-winner");
    }
  },
});

export const offers = test<Act, State, Hosts>({
  id: "checkout-offers",
  description: "One order per code; checkout charges what was seen.",
  maxSteps: 4,
  concurrency: 2,
  cover: { "code-race": 10, "expected-vs-reprice": 10, "price-changed": 10 },
  hosts: { shop: shopHost({ stock: 5, code: true }) },
  state,
  choices: ({ snapshots: { shop } }) => {
    if (isPaid(shop)) {
      return [];
    }
    const amount = shop.price === PRICE ? PRICE + 200 : PRICE;
    const reprice = { op: "reprice" as const, amount, version: shop.version };
    const held = endings(shop);
    return held.length
      ? held
      : [...checkouts(shop, true), choice<Act>(reprice, 3)];
  },
  act,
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
          refusedWith(r, "PRICE_CHANGED", EXHAUSTED.code, OVERLAPPED),
        "checkout-outcome",
        JSON.stringify({ seen, ...r }),
      );
    }
  },
  check(w) {
    const { before, of } = checkOrders(w);
    const { codeUsed, orders, price } = w.snapshots.shop;
    const open = orders.filter(({ status }) => OPEN.includes(status)).length;
    expect(codeUsed, "code-used-by-open-orders").toEqual(open);
    assert(codeUsed <= 1, "code-used-once", `${codeUsed}`);
    const buys = onePerCustomer(of("checkout"), ({ buyer }) => buyer);
    const reprices = of("reprice");
    const stored = reprices.find(({ status }) => status === 200)?.amount;
    expect(price, "reprice-stored").toEqual(stored ?? before?.price ?? PRICE);
    if (reprices.length) {
      assertOneWinner(
        reprices,
        { status: 409, code: "VERSION_CONFLICT" },
        "reprice-one-winner",
      );
    }
    if (buys.length && reprices.length) {
      w.collect("expected-vs-reprice");
    }
    if (buys.some(({ code }) => code === "PRICE_CHANGED")) {
      w.collect("price-changed");
    }
    if (buys.length === 2 && before?.codeUsed === 0) {
      w.collect("code-race");
      assertOneWinner(buys, EXHAUSTED, "code-one-winner");
    }
  },
});
