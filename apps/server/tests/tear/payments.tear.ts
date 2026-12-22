import type { Choice } from "@anomaly/tear/mbt";
import { assert, choice, expect, host, test } from "@anomaly/tear/mbt";

import { newMerchant, newShopper, query } from "./clients";
import { fillCart, newShop, newSingle } from "./fixtures";
import { stripe } from "./harness";
import type { Outcome } from "./invariants";
import {
  assertNoDrift,
  codeOf,
  driftBaseline,
  onePerCustomer,
  OVERLAPPED,
  readDrifts,
} from "./invariants";
import type { SeenOrder } from "./orders";
import {
  CANCEL_LOST,
  disconnectAccount,
  payWebhook,
  seenOrder,
  sessionState,
  whileClosing,
} from "./orders";
import type { Round } from "./rounds";
import { newRound, roundOf, startRound } from "./rounds";

const { shippingAddress } = await import("../utils/helper");

const STOCK = 5;
const NOT_READY = "PAYMENTS_NOT_READY";
const LATER = [0, 15, 40];

type Order = SeenOrder & { buyer: number; session: string | null };
type Act =
  | { op: "checkout"; buyer: number; cut: Order | null }
  | { op: "pay" | "cancel"; order: Order }
  | { op: "disconnect"; after: number };
type Reply = Outcome & {
  buyer: number | null;
  cut: number | null;
  op: Act["op"];
  orderId: string | null;
};
interface Snap {
  account: string;
  drifts: Record<string, string>;
  left: number;
  orders: Order[];
  refunds: number;
  reserved: number;
}
interface State {
  round: Round<Reply, Snap>;
}

const openShop = async () => {
  const { account, api } = await newMerchant();
  const shop = await newShop(api);
  const prices = { [shop.id]: 1000 };
  const item = await newSingle(api, { prices, quantity: STOCK });
  const buyers = await Promise.all([0, 1, 2].map(() => newShopper(shop)));
  const items = [{ variantId: item.variantId, quantity: 1 }];
  await Promise.all(buyers.map((buyer) => fillCart(buyer, items)));
  const held = await Promise.all(
    buyers
      .slice(0, 2)
      .map(({ checkout }) => checkout.post({ shippingAddress }, query)),
  );
  assert(
    held.every(({ data }) => data),
    "open-holds",
  );
  const baseline = await driftBaseline();
  return { account, api, baseline, buyers, item };
};
type App = Awaited<ReturnType<typeof openShop>>;

const checkoutOf = async (app: App, a: Act & { op: "checkout" }) => {
  const buyer = app.buyers[a.buyer];
  assert(buyer, "buyer-known", `${a.buyer}`);
  const buy = () => buyer.checkout.post({ shippingAddress }, query);
  return a.cut
    ? await whileClosing(a.cut, "afterExpire", buy, () =>
        disconnectAccount(app.account),
      )
    : { reply: await buy(), rival: null };
};

const shopHost = host<App, Act, Reply, Snap>({
  open: openShop,
  async act(app, a) {
    const none = { buyer: null, code: null, cut: null, orderId: null };
    if (a.op === "disconnect") {
      await Bun.sleep(a.after);
      const status = await disconnectAccount(app.account);
      return { ...none, op: a.op, status };
    }
    if (a.op === "checkout") {
      const { reply, rival: cut } = await checkoutOf(app, a);
      const { error, status } = reply;
      const { buyer, op } = a;
      return { ...none, op, buyer, cut, status, code: codeOf(error) };
    }
    const { buyer, id: orderId } = a.order;
    const on = { ...none, op: a.op, buyer, orderId };
    if (a.op === "pay") {
      return { ...on, status: await payWebhook(a.order) };
    }
    const { error, status } = await app.api
      .orders({ id: orderId })
      .status.patch({ status: "CANCELLED" });
    return { ...on, status, code: codeOf(error) };
  },
  async observe(app) {
    const [account, orders, stock] = await Promise.all([
      app.api.payments.get({ query: {} }),
      app.api.orders.get({ query: { take: 100 } }),
      app.api.inventories({ id: app.item.inventoryId }).get(),
    ]);
    assert(account.data, "read-account", JSON.stringify(account.error?.value));
    assert(orders.data, "read-orders", JSON.stringify(orders.error?.value));
    assert(stock.data, "read-stock", JSON.stringify(stock.error?.value));
    const intents = new Set(orders.data.map(({ id }) => `pi_${id}`));
    return {
      account: account.data.status,
      orders: orders.data.map((order) => ({
        ...seenOrder(order),
        buyer: app.buyers.findIndex(
          ({ email }) => email === order.customer.email,
        ),
        session: sessionState(order).session,
      })),
      left: stock.data.quantity,
      reserved: stock.data.reserved,
      refunds: stripe.refund.mock.calls.filter(([params]) =>
        intents.has(params?.payment_intent ?? ""),
      ).length,
      drifts: await readDrifts(app.baseline),
    };
  },
});

const choices = ({ account, orders }: Snap): Choice<Act>[] => {
  const pending = orders.filter(({ status }) => status === "PENDING");
  const paid = new Set(
    orders.flatMap((o) => (o.status === "PAID" ? [o.buyer] : [])),
  );
  const buy = (buyer: number, cut: Order | null, weight: number) =>
    choice<Act>({ op: "checkout", buyer, cut }, weight);
  if (account === "DISCONNECTED") {
    const late = orders.filter(
      (o) => o.status === "CANCELLED" && o.session === "open",
    );
    return late.length
      ? [
          buy(2, null, 1),
          ...late.map((order) => choice<Act>({ op: "pay", order }, 2)),
        ]
      : [];
  }
  return [
    ...[0, 1, 2]
      .filter((one) => !paid.has(one))
      .map((one) => buy(one, null, 2)),
    ...pending.flatMap((order) => [
      buy(order.buyer, order, 4),
      choice<Act>({ op: "pay", order }, 8),
      choice<Act>({ op: "cancel", order }),
    ]),
    ...LATER.map((after) => choice<Act>({ op: "disconnect", after }, 3)),
  ];
};

export default test<Act, State, { shop: typeof shopHost }>({
  id: "payments-disconnect",
  description:
    "A disconnected account keeps no unpaid order, and takes none after.",
  maxSteps: 6,
  concurrency: 3,
  cover: {
    "disconnect-vs-checkout": 5,
    "disconnect-vs-placement": 5,
    "disconnect-vs-payment": 5,
    "paid-after-disconnect": 10,
  },
  hosts: { shop: shopHost },
  state: () => ({ round: newRound() }),
  choices: (w) => choices(w.snapshots.shop),
  act(w, a) {
    startRound(w, w.snapshots.shop);
    w.hosts.shop.send(a);
  },
  reply(w, _sent, raw) {
    const r = raw as Reply;
    w.state.round.replies.push(r);
    const refused = (codes: readonly string[]) =>
      r.status === 409 && codes.includes(r.code ?? "");
    const allowed = {
      checkout:
        r.status === 201 || refused([NOT_READY, OVERLAPPED, "CART_EMPTY"]),
      cancel: r.status === 200 || refused(CANCEL_LOST),
      disconnect: r.status === 200,
      pay: r.status === 200 || r.status === null,
    };
    assert(allowed[r.op], `${r.op}-outcome`, JSON.stringify(r));
    assert(r.cut === null || r.cut === 200, "cut-outcome", JSON.stringify(r));
  },
  check(w) {
    const s = w.snapshots.shop;
    assertNoDrift(s.drifts);
    const { before, of, replies } = roundOf(w);
    const [cuts, buys, pays] = [of("disconnect"), of("checkout"), of("pay")];
    const placing = buys.some(({ cut }) => cut !== null);
    const was = before?.account === "DISCONNECTED";
    const off = was || cuts.length > 0 || placing;
    expect(s.account, "account-as-told").toEqual(
      off ? "DISCONNECTED" : "ACTIVE",
    );
    const pending = s.orders.filter(({ status }) => status === "PENDING");
    assert(!(off && pending.length), "no-unpaid-order-left");
    const open = s.orders.filter(({ status }) => status !== "CANCELLED").length;
    const { left, reserved } = s;
    expect({ left, reserved }, "held-by-open-orders").toEqual({
      left: STOCK - open,
      reserved: open,
    });
    expect(s.refunds, "no-refund-out-of-reach").toEqual(0);
    for (const { id, status } of before?.orders ?? []) {
      const now = s.orders.find((order) => order.id === id)?.status;
      assert(status === "PENDING" || now === status, "ended-orders-stay", id);
    }
    for (const { orderId, status } of pays) {
      const now = s.orders.find(({ id }) => id === orderId)?.status;
      assert(status === null || off || now === "PAID", "payment-kept");
    }
    const paying = new Set(pays.map(({ buyer }) => buyer));
    for (const r of buys) {
      const told = JSON.stringify(replies);
      assert(!was || r.code === NOT_READY, "refused-once-disconnected", told);
      assert(off || r.code !== NOT_READY, "active-account-sells", told);
      assert(
        r.code !== "CART_EMPTY" || paying.has(r.buyer),
        "cart-emptied-only-by-its-payment",
        told,
      );
    }
    if (!off) {
      const others = buys.filter(({ buyer }) => !paying.has(buyer));
      const sold = onePerCustomer(others, ({ buyer }) => buyer);
      assert(
        sold.every(({ code }) => !code),
        "active-account-places",
      );
    }
    if (was) {
      expect(s.orders.length, "no-order-after").toEqual(before?.orders.length);
      if (pays.some(({ status }) => status === 200)) {
        w.collect("paid-after-disconnect");
      }
      return;
    }
    if (cuts.length && buys.length) {
      w.collect("disconnect-vs-checkout");
    }
    if (placing) {
      w.collect("disconnect-vs-placement");
    }
    if (off && pays.some(({ status }) => status === 200)) {
      w.collect("disconnect-vs-payment");
    }
  },
});
