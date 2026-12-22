import type { Choice } from "@anomaly/tear/mbt";
import { assert, choice, expect, host, test } from "@anomaly/tear/mbt";

import type { MerchantApi } from "./clients";
import { newMerchant, newShopper, query } from "./clients";
import {
  fillCart,
  newDiscount,
  newShop,
  newSingle,
  percentOff,
  placeOrder,
  uniqueName,
} from "./fixtures";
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
import {
  CANCEL_LOST,
  expireWebhook,
  payWebhook,
  seenOrder,
  sessionState,
  travel,
  whileClosing,
} from "./orders";
import type { Round } from "./rounds";
import { newRound, roundOf, startRound } from "./rounds";

const { shippingAddress } = await import("../utils/helper");
const { sentEmails } = await import("../utils/auth-services");

type Order = SeenOrder & ReturnType<typeof sessionState>;
interface Snap {
  codeUsed: number;
  drifts: Record<string, string>;
  left: number;
  orders: Order[];
  reserved: number;
}

const observeShop = async (app: {
  api: MerchantApi;
  baseline: Awaited<ReturnType<typeof driftBaseline>>;
  discountId?: string;
  item: { inventoryId: string };
  shop: { id: string };
}): Promise<Snap> => {
  const { discountId: id } = app;
  const [orders, stock, discount] = await Promise.all([
    app.api.orders.get({ query: { storeId: app.shop.id, take: 100 } }),
    app.api.inventories({ id: app.item.inventoryId }).get(),
    id && app.api.discounts({ id }).get(),
  ]);
  assert(orders.data, "read-orders", JSON.stringify(orders.error?.value));
  assert(stock.data, "read-stock", JSON.stringify(stock.error?.value));
  return {
    orders: orders.data.map((order) => ({
      ...seenOrder(order),
      ...sessionState(order),
    })),
    left: stock.data.quantity,
    reserved: stock.data.reserved,
    codeUsed: discount ? (discount.data?.codes[0]?.used ?? 0) : 0,
    drifts: await readDrifts(app.baseline),
  };
};

type Rival = "expired" | "cancel" | "paid";
type ReplaceAct =
  | { op: "checkout"; replaced: Order | null; rival: Rival | null }
  | { op: Exclude<Rival, "paid">; order: Order };
type Settled = Outcome & { op: Rival };
type ReplaceReply = Outcome & {
  op: ReplaceAct["op"];
  rival: Settled | null;
};
interface ReplaceState {
  round: Round<ReplaceReply, Snap>;
}

const STOCK = 5;
const OPEN: readonly string[] = ["PENDING", "PAID"];

const openReplaced = async () => {
  const { api } = await newMerchant();
  const shop = await newShop(api);
  const prices = { [shop.id]: 1000 };
  const item = await newSingle(api, { prices, quantity: STOCK });
  const code = uniqueName("ten", "-").toUpperCase();
  const discount = await newDiscount(api, {
    ...percentOff(10, { code, storeIds: [shop.id] }),
    oncePerCustomer: true,
  });
  const shopper = await newShopper(shop);
  await fillCart(shopper, [{ variantId: item.variantId, quantity: 1 }], code);
  const held = await shopper.checkout.post({ shippingAddress }, query);
  assert(held.data, "open-hold", JSON.stringify(held.error?.value));
  const baseline = await driftBaseline();
  return { api, baseline, discountId: discount.id, item, shop, shopper };
};
type Replaced = Awaited<ReturnType<typeof openReplaced>>;

const settle = async (
  { api }: Pick<Replaced, "api">,
  op: Rival,
  order: Order,
): Promise<Settled> => {
  if (op !== "cancel") {
    const send = op === "paid" ? payWebhook : expireWebhook;
    return { op, status: await send(order), code: null };
  }
  const { error, status } = await api
    .orders({ id: order.id })
    .status.patch({ status: "CANCELLED" });
  return { op, status, code: codeOf(error) };
};

const replacedHost = host<Replaced, ReplaceAct, ReplaceReply, Snap>({
  open: openReplaced,
  async act(app, a) {
    if (a.op !== "checkout") {
      return { rival: null, ...(await settle(app, a.op, a.order)), op: a.op };
    }
    const pay = () => app.shopper.checkout.post({ shippingAddress }, query);
    const { replaced, rival: op } = a;
    const moment = op === "paid" ? "beforeExpire" : "afterExpire";
    const { reply, rival } =
      replaced && op
        ? await whileClosing(replaced, moment, pay, () =>
            settle(app, op, replaced),
          )
        : { reply: await pay(), rival: null };
    const { error, status } = reply;
    return { op: a.op, status, code: codeOf(error), rival };
  },
  observe: observeShop,
});

const replaceChoices = ({ orders }: Snap): Choice<ReplaceAct>[] => {
  if (orders.some(({ status }) => status === "PAID")) {
    return [];
  }
  const [held] = orders.filter(({ status }) => status === "PENDING");
  const checkout = (rival: Rival | null, weight: number) =>
    choice<ReplaceAct>(
      { op: "checkout", replaced: held ?? null, rival },
      weight,
    );
  return [
    ...orders
      .filter((o) => o.status === "CANCELLED" && !o.announced)
      .map((order) => choice<ReplaceAct>({ op: "expired", order })),
    checkout(null, held ? 1 : 3),
    ...(held
      ? [
          checkout("expired", 3),
          checkout("cancel", 3),
          checkout("paid", 1),
          choice<ReplaceAct>({ op: "expired", order: held }),
          choice<ReplaceAct>({ op: "cancel", order: held }),
        ]
      : []),
  ];
};

const mayEnd = ({ op, status, code }: Settled) =>
  status === 200 ||
  (op === "cancel"
    ? status === 409 && CANCEL_LOST.includes(code ?? "")
    : status === null);

export default test<
  ReplaceAct,
  ReplaceState,
  { replaced: typeof replacedHost }
>({
  id: "webhooks-replaced",
  description:
    "A checkout replaces its customer's open order once, unless it was paid.",
  maxSteps: 4,
  concurrency: 2,
  cover: {
    "replace-vs-expired": 10,
    "replace-vs-cancel": 10,
    "replace-vs-paid": 10,
    "overlapping-checkouts": 10,
    "event-after-the-app": 10,
  },
  hosts: { replaced: replacedHost },
  state: () => ({ round: newRound() }),
  choices: (w) => replaceChoices(w.snapshots.replaced),
  act(w, a) {
    startRound(w, w.snapshots.replaced);
    w.hosts.replaced.send(a);
  },
  reply(w, _sent, raw) {
    const r = raw as ReplaceReply;
    w.state.round.replies.push(r);
    assert(!r.rival || mayEnd(r.rival), "rival-outcome", JSON.stringify(r));
    const done =
      r.op === "checkout"
        ? r.status === 201 || isOverlapped(r)
        : mayEnd({ ...r, op: r.op });
    assert(done, `${r.op}-outcome`, JSON.stringify(r));
  },
  check(w) {
    const s = w.snapshots.replaced;
    assertNoDrift(s.drifts);
    const pending = s.orders.filter(({ status }) => status === "PENDING");
    const open = s.orders.filter(({ status }) => OPEN.includes(status)).length;
    assert(pending.length <= 1, "one-pending-order", JSON.stringify(s.orders));
    const { left, reserved, codeUsed } = s;
    expect({ left, reserved, codeUsed }, "held-by-open-orders").toEqual({
      left: STOCK - open,
      reserved: open,
      codeUsed: open,
    });
    const { before, of } = roundOf(w);
    const [held] =
      before?.orders.filter(({ status }) => status === "PENDING") ?? [];
    const now = s.orders.find(({ id }) => id === held?.id)?.status;
    const checkouts = of("checkout");
    for (const { rival, ...r } of checkouts) {
      if (rival?.status === 200) {
        w.collect(`replace-vs-${rival.op}`);
        assert(rival.op !== "paid" || now === "PAID", "paid-order-kept");
      }
      assert(now !== "PAID" || isOverlapped(r), "paid-order-not-replaced");
    }
    if (checkouts.length && now !== "PAID") {
      const [won] = onePerCustomer(checkouts);
      expect(won?.status, "new-order-placed").toEqual(201);
      expect(now, "replaced-order-cancelled").toEqual(
        held ? "CANCELLED" : undefined,
      );
      if (checkouts.length === 2) {
        w.collect("overlapping-checkouts");
      }
    }
    const closed = before?.orders.some(
      (o) => o.status === "CANCELLED" && !o.announced,
    );
    if (closed && of("expired").length) {
      w.collect("event-after-the-app");
    }
  },
});

type LapsedAct =
  { op: "checkout"; order: Order | null } | { op: "pay"; order: Order };
type LapsedReply = Outcome & {
  op: LapsedAct["op"];
  event: number | null;
  orderId: string | null;
};
interface LapsedState {
  round: Round<LapsedReply, LapsedSnap>;
}
type LapsedSnap = Snap & { emails: Record<string, number> };

const openLapsed = async () => {
  const { api } = await newMerchant();
  const shop = await newShop(api);
  const prices = { [shop.id]: 1000 };
  const item = await newSingle(api, { prices, quantity: 2 });
  const items = [{ variantId: item.variantId, quantity: 1 }];
  const [rival, ...payers] = [
    await newShopper(shop),
    await newShopper(shop),
    await newShopper(shop),
  ] as const;
  await Promise.all([rival, ...payers].map((one) => fillCart(one, items)));
  const placed = await Promise.all(
    payers.map(async (payer) => ({
      email: payer.email,
      id: (await placeOrder(payer, items)).id,
    })),
  );
  const orders = await api.orders.get({ query: { storeId: shop.id } });
  await Promise.all(
    (orders.data ?? []).map((order) => travel(order, "complete")),
  );
  const baseline = await driftBaseline();
  return { api, baseline, item, placed, rival, shop };
};
type Lapsed = Awaited<ReturnType<typeof openLapsed>>;

const lapsedHost = host<Lapsed, LapsedAct, LapsedReply, LapsedSnap>({
  open: openLapsed,
  async act(app, a) {
    if (a.op === "pay") {
      const status = await payWebhook(a.order);
      const orderId = a.order.id;
      return { op: a.op, status, code: null, event: null, orderId };
    }
    const buy = () => app.rival.checkout.post({ shippingAddress }, query);
    const { order } = a;
    const { reply, rival } = order
      ? await whileClosing(order, "beforeRetrieve", buy, () =>
          payWebhook(order),
        )
      : { reply: await buy(), rival: null };
    const { error, status } = reply;
    const orderId = order?.id ?? null;
    return { op: a.op, status, code: codeOf(error), event: rival, orderId };
  },
  async observe(app) {
    const emails = app.placed.map(({ email, id }) => [
      id,
      sentEmails.filter(({ to }) => to.includes(email)).length,
    ]);
    return { ...(await observeShop(app)), emails: Object.fromEntries(emails) };
  },
});

export const lapsed = test<
  LapsedAct,
  LapsedState,
  { lapsed: typeof lapsedHost }
>({
  id: "webhooks-lapsed",
  description:
    "A lapsed order paid at Stripe is paid once, by a checkout or its event.",
  maxSteps: 5,
  concurrency: 2,
  cover: { "settle-vs-event": 20, "event-after-settle": 10 },
  hosts: { lapsed: lapsedHost },
  state: () => ({ round: newRound() }),
  choices: ({ snapshots: { lapsed: s } }) => {
    const pending = s.orders.filter(({ status }) => status === "PENDING");
    return [
      ...(pending.length ? [null, ...pending] : []).map((order) =>
        choice<LapsedAct>({ op: "checkout", order }, 2),
      ),
      ...s.orders
        .filter(({ announced }) => !announced)
        .map((order) => choice<LapsedAct>({ op: "pay", order })),
    ];
  },
  act(w, a) {
    startRound(w, w.snapshots.lapsed);
    w.hosts.lapsed.send(a);
  },
  reply(w, _sent, raw) {
    const r = raw as LapsedReply;
    w.state.round.replies.push(r);
    const refused = r.status === 409 && r.code === "INSUFFICIENT_STOCK";
    const allowed = r.op === "pay" ? r.status === 200 : refused;
    assert(allowed, `${r.op}-outcome`, JSON.stringify(r));
    assert(
      r.event === null || r.event === 200,
      "event-outcome",
      JSON.stringify(r),
    );
  },
  check(w) {
    const s = w.snapshots.lapsed;
    const { before, of } = roundOf(w);
    assertNoDrift(s.drifts);
    const { left, reserved } = s;
    expect({ left, reserved }, "stock-stays-held").toEqual({
      left: 0,
      reserved: 2,
    });
    const paid = new Set(of("pay").map(({ orderId }) => orderId));
    for (const { id, status } of s.orders) {
      const settled = of("checkout").length > 0 || paid.has(id);
      assert(!settled || status === "PAID", "lapsed-order-settled", status);
      expect(s.emails[id], "one-confirmation-email").toEqual(
        status === "PAID" ? 1 : 0,
      );
    }
    if (of("checkout").some(({ event }) => event === 200)) {
      w.collect("settle-vs-event");
    }
    if (before?.orders.some((o) => o.status === "PAID" && paid.has(o.id))) {
      w.collect("event-after-settle");
    }
  },
});
