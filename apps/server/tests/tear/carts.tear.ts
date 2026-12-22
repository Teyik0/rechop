import type { Choice, DeepReadonly } from "@anomaly/tear/mbt";
import { assert, choice, expect, host, test } from "@anomaly/tear/mbt";

import { newMerchant, newShopper, query } from "./clients";
import { fillCart, newShop, newSingle } from "./fixtures";
import type { Outcome } from "./invariants";
import {
  assertNoDrift,
  codeOf,
  driftBaseline,
  isOverlapped,
  onePerCustomer,
  readDrifts,
} from "./invariants";
import type { SeenOrder } from "./orders";
import { payWebhook, seenOrder } from "./orders";
import type { Round } from "./rounds";
import { newRound, roundOf, startRound } from "./rounds";

const { shippingAddress } = await import("../utils/helper");

const PRICE = 1000;
const STOCK = 500;

type Order = SeenOrder & { quantity: number };
type Act =
  | { op: "add" | "merge"; quantity: number }
  | { op: "checkout" }
  | { op: "pay"; order: Order };
type Reply = Outcome & {
  op: Act["op"];
  orderId: string | null;
  quantity: number;
};
interface Snap {
  drifts: Record<string, string>;
  held: number;
  left: number;
  lines: number;
  orders: Order[];
  total: number;
}
interface State {
  round: Round<Reply, Snap>;
}

const openCart = async () => {
  const { api } = await newMerchant();
  const shop = await newShop(api);
  const prices = { [shop.id]: PRICE };
  const item = await newSingle(api, { prices, quantity: STOCK });
  const shopper = await newShopper(shop);
  await fillCart(shopper, [{ variantId: item.variantId, quantity: 2 }]);
  return { api, baseline: await driftBaseline(), item, shop, shopper };
};

const cartHost = host<Awaited<ReturnType<typeof openCart>>, Act, Reply, Snap>({
  open: openCart,
  async act(app, a) {
    const { cart, checkout } = app.shopper;
    if (a.op === "pay") {
      const { id: orderId, quantity } = a.order;
      const status = await payWebhook(a.order);
      return { op: a.op, status, code: null, orderId, quantity };
    }
    if (a.op === "checkout") {
      const sent = await checkout.post({ shippingAddress }, query);
      const { data, error, status } = sent;
      const [line] = data?.order.items ?? [];
      const orderId = data?.order.id ?? null;
      const quantity = line?.quantity ?? 0;
      return { op: a.op, status, code: codeOf(error), orderId, quantity };
    }
    const { quantity } = a;
    const items = [{ variantId: app.item.variantId, quantity }];
    const { error, status } =
      a.op === "add"
        ? await cart.patch({ items: { add: items } }, query)
        : await cart.merge.post({ items }, query);
    return { op: a.op, status, code: codeOf(error), orderId: null, quantity };
  },
  async observe(app) {
    const [cart, orders, stock] = await Promise.all([
      app.shopper.cart.get(query),
      app.api.orders.get({ query: { storeId: app.shop.id, take: 100 } }),
      app.api.inventories({ id: app.item.inventoryId }).get(),
    ]);
    assert(cart.data, "read-cart", JSON.stringify(cart.error?.value));
    assert(orders.data, "read-orders", JSON.stringify(orders.error?.value));
    assert(stock.data, "read-stock", JSON.stringify(stock.error?.value));
    return {
      held: cart.data.lines.reduce((sum, line) => sum + line.quantity, 0),
      left: stock.data.quantity,
      lines: cart.data.lines.length,
      orders: orders.data.map((order) => ({
        ...seenOrder(order),
        quantity: order.items.reduce((sum, line) => sum + line.quantity, 0),
      })),
      total: cart.data.subtotalAmount,
      drifts: await readDrifts(app.baseline),
    };
  },
});

const pendingOf = ({ orders }: DeepReadonly<Snap>) =>
  orders.filter(({ status }) => status === "PENDING");

const choices = (s: Snap): Choice<Act>[] => {
  const pending = pendingOf(s);
  return [
    choice<Act>({ op: "add", quantity: 1 }, 2),
    choice<Act>({ op: "add", quantity: 3 }),
    choice<Act>({ op: "merge", quantity: 1 }),
    choice<Act>({ op: "merge", quantity: s.held + 2 }, 2),
    ...(s.held
      ? [choice<Act>({ op: "checkout" }, pending.length ? 2 : 6)]
      : []),
    ...pending.map((order) => choice<Act>({ op: "pay", order }, 6)),
  ];
};

type Change = (held: number) => number;
const keep: Change = (held) => held;
const changeOf = ({ op, quantity, status }: DeepReadonly<Reply>): Change =>
  ({
    add: (held: number) => held + quantity,
    checkout: keep,
    merge: (held: number) => Math.max(held, quantity),
    pay:
      status === null ? keep : (held: number) => Math.max(held - quantity, 0),
  })[op];

export default test<Act, State, { cart: typeof cartHost }>({
  id: "carts-payment",
  description:
    "A payment takes what was ordered out of the cart, and nothing added since.",
  maxSteps: 10,
  concurrency: 2,
  cover: {
    "pay-vs-add": 10,
    "pay-vs-merge": 10,
    "pay-twice": 10,
    "pay-vs-checkout": 5,
  },
  hosts: { cart: cartHost },
  state: () => ({ round: newRound() }),
  choices: (w) => choices(w.snapshots.cart),
  act(w, a) {
    startRound(w, w.snapshots.cart);
    w.hosts.cart.send(a);
  },
  reply(w, _sent, raw) {
    const r = raw as Reply;
    w.state.round.replies.push(r);
    const empty = r.status === 409 && r.code === "CART_EMPTY";
    const allowed = {
      add: r.status === 200,
      checkout: r.status === 201 || empty || isOverlapped(r),
      merge: r.status === 200,
      pay: r.status === 200 || r.status === null,
    };
    assert(allowed[r.op], `${r.op}-outcome`, JSON.stringify(r));
  },
  check(w) {
    const s = w.snapshots.cart;
    assertNoDrift(s.drifts);
    expect(s.total, "cart-total-adds-up").toEqual(s.held * PRICE);
    expect(s.lines, "one-line-per-variant").toEqual(s.held ? 1 : 0);
    assert(pendingOf(s).length <= 1, "one-pending-order");
    const ordered = s.orders
      .filter(({ status }) => status !== "CANCELLED")
      .reduce((sum, { quantity }) => sum + quantity, 0);
    expect(s.left, "stock-held-by-orders").toEqual(STOCK - ordered);
    const { before, of, replies } = roundOf(w);
    if (!before) {
      return;
    }
    const due = new Set(pendingOf(before).map(({ id }) => id));
    const [first, second] = replies;
    const twice = first?.op === "pay" && first.orderId === second?.orderId;
    const one = first ? changeOf(first) : keep;
    const two = second && !twice ? changeOf(second) : keep;
    const { held } = before;
    const ends = [two(one(held)), one(two(held))];
    assert(ends.includes(s.held), "cart-keeps-the-rest", `${ends} ${s.held}`);
    const moments = [held, one(held), two(held)];
    const [checkouts, pays] = [of("checkout"), of("pay")];
    const placed = checkouts.some(({ status }) => status === 201);
    assert(
      placed || pays.length || !checkouts.length,
      "refused-only-while-paid",
      JSON.stringify(replies),
    );
    if (!pays.length) {
      onePerCustomer(checkouts);
    }
    for (const { quantity } of checkouts.filter((r) => !isOverlapped(r))) {
      assert(
        moments.includes(quantity),
        "order-takes-the-cart",
        `${moments} ${quantity}`,
      );
    }
    for (const { orderId, status } of pays) {
      const now = s.orders.find(({ id }) => id === orderId)?.status;
      expect(now, "paid-or-replaced").toEqual(status ? "PAID" : "CANCELLED");
      assert(status || placed, "session-closed-only-by-a-checkout");
    }
    const pay = pays.find((r) => r.status && due.has(r.orderId ?? ""));
    if (pay && twice) {
      w.collect("pay-twice");
    }
    if (pay && of("add").length) {
      w.collect("pay-vs-add");
    }
    if (pay && of("merge").length) {
      w.collect("pay-vs-merge");
    }
    if (pay && checkouts.some(isOverlapped)) {
      w.collect("pay-vs-checkout");
    }
  },
});
