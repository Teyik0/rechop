import type {
  CheckWorld,
  Choice,
  DeepReadonly,
  World,
} from "@anomaly/tear/mbt";
import { assert, choice, expect, host, test } from "@anomaly/tear/mbt";

import { newMerchant, newShopper, query } from "./clients";
import {
  failed,
  fillCart,
  homeOf,
  newLocation,
  newPool,
  newShop,
  newSingle,
  placeOrder,
  sendStock,
} from "./fixtures";
import type { Outcome } from "./invariants";
import {
  assertNoDrift,
  assertOneWinner,
  codeOf,
  driftBaseline,
  readDrifts,
} from "./invariants";
import { payWebhook } from "./orders";
import type { Round } from "./rounds";
import { newRound, roundOf, startRound } from "./rounds";

const { shippingAddress } = await import("../utils/helper");

const SHORT = { status: 409, code: "INSUFFICIENT_STOCK" };
const LATER = [0, 3, 6, 10, 20];
const watch = () => {
  const calls = { open: 0, sent: 0 };
  return async <T>(send: () => PromiseLike<T>, after = 0) => {
    await Bun.sleep(after);
    const met = calls.open > 0;
    calls.sent += 1;
    calls.open += 1;
    const { sent } = calls;
    const done = await send();
    calls.open -= 1;
    return { done, raced: met || calls.sent !== sent };
  };
};
type Act = { after?: number; short: boolean } & (
  | { op: "adjust"; at: string; delta: 1 | -1 }
  | { op: "count"; at: string; count: number }
  | { op: "transfer"; from: string; to: string }
  | { op: "buy"; buyer: number }
  | { op: "cancel"; orderId: string }
  | { op: "prepare"; orderId: string; parcelId: string; at: string }
);
type Reply = Act &
  Outcome & { onHand?: number; raced: boolean; reserved?: number };

interface Snap {
  drifts: Record<string, string>;
  levels: { at: string; onHand: number; reserved: number; quantity: number }[];
  orders: {
    id: string;
    email: string | null;
    status: string;
    parcels: { id: string; at: string; quantity: number; status: string }[];
  }[];
  total: { quantity: number; reserved: number };
}
interface State {
  round: Round<Reply, Snap>;
}
type Hosts = { stock: typeof stock };

const openStock = async () => {
  const { api } = await newMerchant();
  const { locationId: main } = await homeOf(api);
  const far = await newLocation(api);
  const stockPoolId = await newPool(api, [main, far]);
  const shop = await newShop(api, { stockPoolId });
  const { inventoryId, variantId } = await newSingle(api, {
    prices: { [shop.id]: 1000 },
    quantity: 9,
    locationId: main,
  });
  await sendStock(api, inventoryId, { from: main, to: far, quantity: 1 });
  const items = [{ variantId, quantity: 1 }];
  const opened = Array.from({ length: 6 }, () => newShopper(shop));
  const buyers = await Promise.all(opened);
  const [holding, paying] = [buyers.slice(0, 2), buyers.slice(2)];
  await Promise.all(holding.map((buyer) => fillCart(buyer, items)));
  await Promise.all(paying.map((buyer) => placeOrder(buyer, items)));
  const { data, error } = await api.orders.get({ query: { storeId: shop.id } });
  if (error) {
    throw failed("openStock orders", error);
  }
  await Promise.all(data.map(payWebhook));
  const baseline = await driftBaseline();
  const [locations, watched] = [[main, far], watch()];
  return { api, baseline, buyers, inventoryId, locations, shop, watched };
};
type App = Awaited<ReturnType<typeof openStock>>;

const call = (app: App, a: Act) => {
  if (a.op === "buy") {
    const buyer = app.buyers[a.buyer];
    assert(buyer, "buyer-known", String(a.buyer));
    return buyer.checkout.post({ shippingAddress }, query);
  }
  if (a.op === "cancel" || a.op === "prepare") {
    const order = app.api.orders({ id: a.orderId });
    return a.op === "cancel"
      ? order.status.patch({ status: "CANCELLED" })
      : order
          .fulfillments({ fulfillmentId: a.parcelId })
          .patch({ status: "PREPARED" });
  }
  const one = app.api.inventories({ id: app.inventoryId });
  if (a.op === "transfer") {
    return one.transfers.post({ from: a.from, to: a.to, quantity: 1 });
  }
  return one.patch(
    a.op === "count"
      ? { count: a.count, locationId: a.at }
      : { adjust: a.delta, locationId: a.at },
  );
};

const stock = host<App, Act, Reply, Snap>({
  open: openStock,
  async act(app, a) {
    const { done, raced } = await app.watched(
      async () => await call(app, a),
      a.after,
    );
    const { data, error, status } = done;
    const reply = { ...a, status, code: codeOf(error), raced };
    if (!(data && "reserved" in data)) {
      return reply;
    }
    const { quantity, reserved } = data;
    return { ...reply, onHand: quantity + reserved, reserved };
  },
  async observe(app) {
    const one = app.api.inventories({ id: app.inventoryId });
    const [total, levels, orders] = await Promise.all([
      one.get(),
      one.levels.get(),
      app.api.orders.get({ query: { storeId: app.shop.id, take: 100 } }),
    ]);
    assert(total.data && levels.data, "read-stock", app.inventoryId);
    assert(orders.data, "read-orders", JSON.stringify(orders.error?.value));
    return {
      total: { quantity: total.data.quantity, reserved: total.data.reserved },
      levels: levels.data.map(({ locationId: at, ...level }) => ({
        at,
        onHand: level.onHand,
        reserved: level.reserved,
        quantity: level.quantity,
      })),
      orders: orders.data.map(({ id, status, customer, fulfillments }) => ({
        id,
        status,
        email: customer.email,
        parcels: fulfillments.map((parcel) => ({
          id: parcel.id,
          at: parcel.location.id,
          status: parcel.status,
          quantity: parcel.items[0]?.quantity ?? 0,
        })),
      })),
      drifts: await readDrifts(app.baseline),
    };
  },
});

const orderChoices = (w: World<State, Hosts>): Choice<Act>[] => {
  const { orders, total } = w.snapshots.stock;
  const pending = orders.filter(({ status }) => status === "PENDING");
  const open = orders.filter(({ status }) => status !== "CANCELLED");
  return [
    ...w.apps.stock.buyers.flatMap(({ email }, buyer) =>
      open.some((order) => order.email === email)
        ? []
        : [choice<Act>({ op: "buy", buyer, short: total.quantity < 1 }, 3)],
    ),
    ...pending.map(({ id }) =>
      choice<Act>({ op: "cancel", orderId: id, short: false }, 2),
    ),
  ];
};

const applied = (levels: Readonly<Record<string, number>>, r: Reply) => {
  const by = (at: string, units: number) => ({
    [at]: (levels[at] ?? 0) + units,
  });
  switch (r.op) {
    case "transfer":
      return { ...levels, ...by(r.from, -1), ...by(r.to, 1) };
    case "count":
      return { ...levels, [r.at]: r.count };
    case "adjust":
      return { ...levels, ...by(r.at, r.delta) };
    case "prepare":
      return { ...levels, ...by(r.at, -1) };
    default:
      return levels;
  }
};
const RESERVES: Record<string, number> = { buy: 1, cancel: -1, prepare: -1 };
const onHandOf = ({ levels }: DeepReadonly<Snap>) =>
  Object.fromEntries(levels.map(({ at, onHand }) => [at, onHand]));

const explains = (
  before: DeepReadonly<Snap>,
  after: DeepReadonly<Snap>,
  order: readonly Reply[],
) => {
  let [levels, { reserved }] = [onHandOf(before), before.total];
  const told = order.every((r) => {
    levels = applied(levels, r);
    reserved += RESERVES[r.op] ?? 0;
    const onHand = Object.values(levels).reduce((sum, n) => sum + n, 0);
    return (
      r.onHand === undefined || (r.onHand === onHand && r.reserved === reserved)
    );
  });
  return told && JSON.stringify(levels) === JSON.stringify(onHandOf(after));
};

const checkRound = (w: CheckWorld<DeepReadonly<State>, Hosts>) => {
  const s = w.snapshots.stock;
  assertNoDrift(s.drifts);
  const sum = (key: "quantity" | "reserved") =>
    s.levels.reduce((total, level) => total + level[key], 0);
  expect(s.total, "stock-is-sum-of-levels").toEqual({
    quantity: sum("quantity"),
    reserved: sum("reserved"),
  });
  const parcels = s.orders.flatMap((order) => order.parcels);
  for (const { at, reserved } of s.levels) {
    const held = parcels
      .filter((parcel) => parcel.at === at && parcel.status === "PENDING")
      .reduce((total, { quantity }) => total + quantity, 0);
    expect(reserved, "reserved-by-pending-parcels").toEqual(held);
  }
  const round = roundOf(w);
  const { before, replies } = round;
  const done = replies.filter(({ code }) => code === null);
  for (const r of replies) {
    assert(
      done.includes(r) ? !r.short || replies.length > 1 : r.short || replies[1],
      "refused-when-short-or-raced",
      JSON.stringify(replies),
    );
  }
  assert(
    !before ||
      [done, done.toReversed()].some((order) => explains(before, s, order)),
    "levels-are-what-was-sent",
    JSON.stringify({ replies, was: before?.levels, now: s.levels }),
  );
  return round;
};

const base = {
  maxSteps: 12,
  concurrency: 2,
  hosts: { stock },
  state: (): State => ({ round: newRound() }),
  act(w: World<State, Hosts>, a: Act) {
    startRound(w, w.snapshots.stock);
    w.hosts.stock.send(a);
  },
  reply(w: World<State, Hosts>, _sent: unknown, raw: unknown) {
    const r = raw as Reply;
    w.state.round.replies.push(r);
    const lost = {
      cancel: "INVALID_STATUS_TRANSITION",
      prepare: "INVALID_FULFILLMENT_TRANSITION",
    };
    const code = r.op in lost ? Reflect.get(lost, r.op) : SHORT.code;
    assert(
      r.code === null
        ? r.status === (r.op === "buy" ? 201 : 200)
        : r.status === 409 && r.code === code,
      `${r.op}-outcome`,
      JSON.stringify(r),
    );
  },
};

export default test<Act, State, Hosts>({
  ...base,
  id: "inventory-levels-add-up",
  description: "A stock is the sum of its levels, each moved as it was sent.",
  cover: {
    "adjust-race": 10,
    "transfer-race": 5,
    "checkout-vs-stock-move": 10,
  },
  choices(w) {
    const [main = "", far = ""] = w.apps.stock.locations;
    return [
      ...orderChoices(w),
      ...w.snapshots.stock.levels.flatMap(({ at, quantity }) => {
        const [to, short] = [at === main ? far : main, quantity < 1];
        return [
          choice<Act>({ op: "adjust", at, delta: 1, short: false }),
          choice<Act>({ op: "adjust", at, delta: -1, short }, 2),
          choice<Act>(
            { op: "transfer", from: at, to, short },
            quantity === 1 ? 6 : 1,
          ),
        ];
      }),
    ];
  },
  check(w) {
    const { before, of, replies } = checkRound(w);
    const [first, second] = replies;
    const [at, also] = replies.flatMap((r) =>
      r.op === "adjust" && !r.short ? [r.at] : [],
    );
    if (at && at === also) {
      w.collect("adjust-race");
    }
    if (first?.op === "transfer" && second?.op === "transfer") {
      const source = before?.levels.find((level) => level.at === first.from);
      if (first.from === second.from && source?.quantity === 1) {
        w.collect("transfer-race");
        assertOneWinner(replies, SHORT, "last-unit-transfer-one-winner");
      }
    }
    const [buy, moved] = [of("buy")[0], of("adjust", "transfer")[0]];
    if (buy?.raced && moved && !(buy.short || moved.short)) {
      w.collect("checkout-vs-stock-move");
    }
  },
});

export const counts = test<Act, State, Hosts>({
  ...base,
  id: "inventory-levels-count",
  description:
    "A count leaves what was counted, less only what leaves after it, and never less than the open orders hold.",
  cover: { "count-vs-checkout": 20, "count-vs-prepare": 20 },
  choices(w) {
    const { levels, orders } = w.snapshots.stock;
    const { at: main = "", onHand = 0, reserved = 0 } = levels[0] ?? {};
    return [
      ...orderChoices(w),
      ...orders
        .filter(({ status }) => status === "PAID")
        .flatMap(({ id: orderId, parcels }) =>
          parcels.flatMap(({ id: parcelId, at, status }) => {
            const parcel = { orderId, parcelId, at, short: false };
            return status === "PENDING"
              ? [choice<Act>({ op: "prepare", ...parcel }, 4)]
              : [];
          }),
        ),
      ...[reserved - 1, reserved, onHand + 1]
        .filter((count) => count >= 0)
        .flatMap((count) =>
          LATER.map((after) => {
            const short = count < reserved;
            return choice<Act>({ op: "count", at: main, count, short, after });
          }),
        ),
    ];
  },
  check(w) {
    const { before, of } = checkRound(w);
    const [held = 0, holds = 0] = [before, w.snapshots.stock].map(
      (one) => one?.levels[0]?.reserved ?? 0,
    );
    const taken = of("count").flatMap((r) => (r.op === "count" ? [r] : []));
    for (const { count, code } of taken) {
      assert(
        code === null
          ? count >= Math.min(held, holds)
          : count < Math.max(held, holds),
        "count-covers-open-orders",
        JSON.stringify({ count, code, held, holds }),
      );
    }
    const [rival] = of("buy", "prepare");
    if (!(rival?.raced && taken.length)) {
      return;
    }
    if (rival.op === "prepare") {
      w.collect("count-vs-prepare");
    } else if (!(rival.short || taken[0]?.short)) {
      w.collect("count-vs-checkout");
    }
  },
});
