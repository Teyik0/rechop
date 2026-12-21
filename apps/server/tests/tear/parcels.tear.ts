import type {
  CheckWorld,
  Choice,
  DeepReadonly,
  World,
} from "@anomaly/tear/mbt";
import { assert, choice, expect, host, test } from "@anomaly/tear/mbt";
import type * as OrderModel from "@rechop/server/modules/orders/model";

import { newMerchant, newShopper } from "./clients";
import { newShop, newSingle, placeOrder, uniqueName } from "./fixtures";
import type { Outcome } from "./invariants";
import {
  assertNoDrift,
  assertOneWinner,
  codeOf,
  driftBaseline,
  readDrifts,
} from "./invariants";
import { payWebhook } from "./orders";

type Status = OrderModel.FulfillmentStatus;
const STEPS: string[] = ["PENDING", "PREPARED", "SHIPPED", "DELIVERED"];
const NEXT = ["PREPARED", "SHIPPED", "DELIVERED"] as const;
const rank = (status: Status) => STEPS.indexOf(status);
const REFUSED: Record<Act["op"], readonly string[]> = {
  refund: ["INVALID_STATUS_TRANSITION"],
  advance: ["INVALID_FULFILLMENT_TRANSITION", "ORDER_NOT_PAID"],
  move: ["LOCATION_LACKS_STOCK", "FULFILLMENT_NOT_MOVABLE", "ORDER_NOT_PAID"],
};
const LOSER = {
  advance: { status: 409, code: "INVALID_FULFILLMENT_TRANSITION" },
  move: { status: 404, code: "FULFILLMENT_NOT_FOUND" },
} as const;

const ms = (date: Date | null) => date?.getTime() ?? null;
type Seen = OrderModel.shopperOrder | OrderModel.orderResult;
/** What the merchant and the customer both see of an order. */
const viewOf = ({ id, status, shipping, fulfillments }: Seen) => ({
  id,
  status,
  shipping,
  parcels: fulfillments.map((p) => ({
    id: p.id,
    status: p.status,
    tracking: p.trackingNumber,
    items: p.items.map((i) => ({ line: i.orderItemId, n: i.quantity ?? 0 })),
    dates: [ms(p.preparedAt), ms(p.shippedAt), ms(p.deliveredAt)],
  })),
});
type Parcel = ReturnType<typeof viewOf>["parcels"][number];
/** The merchant's order, with where each parcel leaves from and the stock of each line. */
const orderOf = (
  order: OrderModel.orderResult,
  stockOf: Readonly<Record<string, string>>,
) => ({
  ...viewOf(order),
  userId: order.userId,
  lines: Object.fromEntries(order.items.map((l) => [l.id, l.quantity])),
  stock: Object.fromEntries(
    order.items.map(({ id, variantId }) => [id, stockOf[variantId ?? ""]]),
  ),
  at: order.fulfillments.map(({ location }) => location.id),
});
type Order = ReturnType<typeof orderOf>;

/** A refund of the order, or a step or a move (short: too little free stock there) of one of its parcels. */
interface Act {
  items?: string[];
  op: "refund" | "advance" | "move";
  orderId: string;
  parcelId: string | null;
  short: boolean;
  step?: OrderModel.fulfillmentStep["status"];
  to: string | null;
}
type Reply = Act & Outcome;
interface Snap {
  drifts: Record<string, string>;
  levels: { key: string; onHand: number; reserved: number; quantity: number }[];
  /** The order ids the merchant lists, then each customer. */
  listed: string[][];
  /** The orders a list or a customer reads otherwise than the merchant's GET. */
  mismatch: string[];
  orders: Order[];
}
type State = { round: { step: number; replies: Reply[] } };

const failed = (what: string, error: { status: unknown; value: unknown }) =>
  new Error(`${what}: ${error.status} ${JSON.stringify(error.value)}`);

/** Two paid orders of X and Y, each in two parcels, X from near and Y from far; far also holds one free X, near no Y. */
const openShop = async () => {
  const { api } = await newMerchant();
  const [near = "", far = ""] = await Promise.all(
    [1, 2].map(async () => {
      const name = uniqueName("depot");
      const { data, error } = await api.locations.post({ name });
      if (error) {
        throw failed("location", error);
      }
      return data.id;
    }),
  );
  const locations = [near, far];
  const pool = await api.pools.post({ name: uniqueName("pool"), locations });
  if (pool.error) {
    throw failed("pool", pool.error);
  }
  const shop = await newShop(api, { stockPoolId: pool.data.id });
  const prices = { [shop.id]: 1000 };
  const x = await newSingle(api, { prices, quantity: 3, locationId: near });
  const y = await newSingle(api, { prices, quantity: 4, locationId: far });
  const buyers = [await newShopper(shop), await newShopper(shop)] as const;
  const items = [x, y].map(({ variantId }) => ({ variantId, quantity: 1 }));
  await Promise.all(buyers.map((buyer) => placeOrder(buyer, items)));
  const [moved, placed] = await Promise.all([
    api
      .inventories({ id: x.inventoryId })
      .transfers.post({ from: near, to: far, quantity: 1 }),
    api.orders.get({ query: { storeId: shop.id } }),
  ]);
  if (moved.error) {
    throw failed("transfer", moved.error);
  }
  if (placed.error) {
    throw failed("orders", placed.error);
  }
  await Promise.all(placed.data.map(payWebhook));
  const stockOf = Object.fromEntries(
    [x, y].map(({ variantId, inventoryId }) => [variantId, inventoryId]),
  );
  const initial = new Map([
    [`${x.inventoryId} ${near}`, 2],
    [`${x.inventoryId} ${far}`, 1],
    [`${y.inventoryId} ${far}`, 4],
  ]);
  const orderIds = placed.data.map(({ id }) => id).toSorted();
  const baseline = await driftBaseline();
  return { api, baseline, buyers, initial, stockOf, locations, orderIds, shop };
};
type App = Awaited<ReturnType<typeof openShop>>;

const shopHost = host<App, Act, Reply, Snap>({
  open: openShop,
  async act(app, a) {
    const order = app.api.orders({ id: a.orderId });
    const parcel = order.fulfillments({ fulfillmentId: a.parcelId ?? "" });
    const step =
      a.step === "SHIPPED"
        ? { status: a.step, trackingNumber: `TRK-${a.parcelId}` }
        : { status: a.step ?? "PREPARED" };
    const { status, error } =
      a.op === "refund"
        ? await order.status.patch({ status: "REFUNDED" })
        : a.op === "move"
          ? await parcel.move.post({ locationId: a.to ?? "", items: a.items })
          : await parcel.patch(step);
    return { ...a, status, code: codeOf(error) };
  },
  async observe(app) {
    const [list, ...read] = await Promise.all([
      app.api.orders.get({ query: { storeId: app.shop.id, take: 100 } }),
      ...app.orderIds.map((id) => app.api.orders({ id }).get()),
    ]);
    const lists = await Promise.all(
      app.buyers.map((buyer) => buyer.orders.get({ query: {} })),
    );
    const levels = await Promise.all(
      Object.values(app.stockOf).map(async (id) => {
        const { data, error } = await app.api.inventories({ id }).levels.get();
        assert(data, "read-levels", JSON.stringify(error?.value));
        return data.map((l) => ({ ...l, key: `${id} ${l.locationId}` }));
      }),
    );
    assert(list?.data, "read-list", JSON.stringify(list?.error?.value));
    const orders = read.map(({ data, error }) => {
      assert(data, "read-order", JSON.stringify(error?.value));
      return data;
    });
    const seen = lists.map(({ data, error }) => {
      assert(data, "read-customer-orders", JSON.stringify(error?.value));
      return data;
    });
    const byId = new Map(orders.map((one) => [one.id, one]));
    const same = (a: unknown, b: unknown) =>
      JSON.stringify(a) === JSON.stringify(b);
    const differs = (one: OrderModel.shopperOrder, merchant?: Seen) =>
      !(merchant && same(viewOf(one), viewOf(merchant))) ||
      one.fulfillments.some((p) => Object.hasOwn(p, "location"));
    return {
      orders: orders.map((one) => orderOf(one, app.stockOf)),
      levels: levels.flat(),
      listed: [list.data, ...seen].map((ids) =>
        ids.map(({ id }) => id).toSorted(),
      ),
      mismatch: [
        ...list.data.filter((one) => !same(one, byId.get(one.id))),
        ...seen.flat().filter((one) => differs(one, byId.get(one.id))),
      ].map(({ id }) => id),
      drifts: await readDrifts(app.baseline),
    };
  },
});
type Hosts = { shop: typeof shopHost };

/** A paid order may be refunded; each live parcel steps forward or, with moves, leaves whole or in part for the other location. */
const choicesOf = (s: Snap, app: DeepReadonly<App>, moving: boolean) =>
  s.orders.flatMap((order): Choice<Act>[] => {
    if (order.status !== "PAID") {
      return [];
    }
    const short = (to: string, items: readonly Parcel["items"][number][]) =>
      items.some(({ line, n }) => {
        const key = `${order.stock[line]} ${to}`;
        return (s.levels.find((l) => l.key === key)?.quantity ?? 0) < n;
      });
    const none = { parcelId: null, to: null, short: false };
    return [
      choice<Act>({ op: "refund", orderId: order.id, ...none }),
      ...order.parcels.flatMap(({ id: parcelId, status, items }, index) => {
        const step = NEXT[rank(status)];
        const base = { ...none, orderId: order.id, parcelId };
        const advance = step
          ? [choice<Act>({ op: "advance", ...base, step }, 3)]
          : [];
        if (!moving || rank(status) < 0 || rank(status) > 1) {
          return advance;
        }
        const to = app.locations.find((one) => one !== order.at[index]) ?? "";
        const parts = items.length > 1 ? [items.slice(0, 1), items] : [items];
        return [
          ...advance,
          ...parts.map((part) => {
            const lines = part === items ? undefined : [part[0]?.line ?? ""];
            const move = { op: "move", ...base, to, items: lines } as const;
            return choice<Act>({ ...move, short: short(to, part) }, 4);
          }),
        ];
      }),
    ];
  });

const send = (w: World<State, Hosts>, a: Act) => {
  if (w.state.round.step !== w.step) {
    w.state.round = { step: w.step, replies: [] };
  }
  w.hosts.shop.send(a);
};

// A parcel moved in the same round has a new id: FULFILLMENT_NOT_FOUND.
const record = (w: { state: State }, r: Reply) => {
  w.state.round.replies.push(r);
  const gone = r.status === 404 && r.code === "FULFILLMENT_NOT_FOUND";
  const refused = r.status === 409 && REFUSED[r.op].includes(r.code ?? "");
  const outcome = r.status === 200 || gone || refused;
  assert(outcome, `${r.op}-outcome`, JSON.stringify(r));
};

/** Dates and tracking follow the status, in order; a cancelled parcel may have been prepared. */
const shaped = ({ status, tracking, dates }: DeepReadonly<Parcel>) => {
  const step = rank(status);
  const times = dates.filter((at) => at !== null);
  return (
    dates.every((at, i) => (at !== null) === step > i || (step < 0 && !i)) &&
    (tracking !== null) === step >= 2 &&
    times.every((at, i) => at >= (times[i - 1] ?? at))
  );
};

const checkOrder = (order: DeepReadonly<Order>) => {
  const held: Record<string, number> = {};
  for (const parcel of order.parcels) {
    const step = rank(parcel.status);
    const fits = order.status === "PAID" ? step >= 0 : step < 0 || step > 1;
    assert(shaped(parcel), "parcel-shape", JSON.stringify(parcel));
    assert(fits, "parcel-fits-order", `${order.status} ${parcel.status}`);
    assert(parcel.items.length > 0, "parcel-not-empty", parcel.id);
    for (const { line, n } of parcel.items) {
      held[line] = (held[line] ?? 0) + n;
    }
  }
  expect(held, "parcel-quantities-conserved").toEqual(order.lines);
  const statuses: string[] = order.parcels.map(({ status }) => status);
  const least = STEPS.find((step) => statuses.includes(step)) ?? null;
  const shipping = order.status === "PAID" ? least : null;
  assert(order.shipping === shipping, "shipping-least-advanced", `${shipping}`);
  const shipped = order.parcels.map(({ dates }) => dates[1] ?? null);
  const head = shipped.slice(0, shipped.filter((at) => at !== null).length);
  assert(
    head.every((at, i) => at !== null && (i === 0 || at > (head[i - 1] ?? 0))),
    "shipped-parcels-first",
    JSON.stringify(shipped),
  );
};

/** Each reserved unit is a pending parcel there, each unit gone a prepared one, whatever moved. */
const checkLevels = (s: DeepReadonly<Snap>, app: DeepReadonly<App>) => {
  const onHand = new Map(app.initial);
  const reserved = new Map<string, number>();
  for (const order of s.orders) {
    order.parcels.forEach(({ status, items }, index) => {
      for (const { line, n } of items) {
        const key = `${order.stock[line]} ${order.at[index]}`;
        const [sum, by] = status === "PENDING" ? [reserved, n] : [onHand, -n];
        sum.set(key, (sum.get(key) ?? 0) + (status === "CANCELLED" ? 0 : by));
      }
    });
  }
  const has = (key: string) => `${key} ${onHand.get(key) ?? 0}`;
  expect(
    s.levels.map((l) => `${l.key} ${l.onHand} ${l.reserved}`),
    "levels-follow-parcels",
  ).toEqual(s.levels.map(({ key }) => `${has(key)} ${reserved.get(key) ?? 0}`));
};

/** Every invariant of a step, and the races its round ran. */
const checkParcels = (w: CheckWorld<DeepReadonly<State>, Hosts>) => {
  const s = w.snapshots.shop;
  const app = w.apps.shop;
  assertNoDrift(s.drifts);
  s.orders.forEach(checkOrder);
  checkLevels(s, app);
  const paid = s.orders.filter((o) => o.status !== "PENDING");
  expect(s.listed, "each-sees-its-orders").toEqual([
    app.orderIds,
    ...app.buyers.map(({ userId }) =>
      paid.filter((o) => o.userId === userId).map(({ id }) => id),
    ),
  ]);
  expect(s.mismatch, "views-match-the-order").toEqual([]);
  const round = w.state.round.step === w.step ? w.state.round.replies : [];
  for (const r of round) {
    const rivals = round.filter(
      (o) => o !== r && (o.orderId === r.orderId || (o.to && o.to === r.to)),
    );
    const lacks = r.code === "LOCATION_LACKS_STOCK";
    const caused = r.status === 200 || rivals.length > 0 || (lacks && r.short);
    assert(caused, "refusal-has-a-cause", JSON.stringify(round));
    const alone = !r.short || round.length > 1 || lacks;
    assert(alone, "short-move-refused", JSON.stringify(r));
  }
  for (const op of ["advance", "move"] as const) {
    const [one, two] = round.filter((r) => r.op === op);
    if (one && two && one.parcelId === two.parcelId && !one.short) {
      w.collect(`double-${op}`);
      assertOneWinner([one, two], LOSER[op], `${op}-one-winner`);
    }
    if (op === "move" && one && two && one.orderId !== two.orderId) {
      w.collect(one.to === two.to ? "move-race" : "moves");
    }
  }
  const ops = new Set(round.flatMap(({ op, code }) => [op, code]));
  const parcels = s.orders.flatMap((o) => o.parcels.map((p) => ({ ...p, o })));
  const labels = {
    "advance-refund": ops.has("advance") && ops.has("refund"),
    "move-short": ops.has("LOCATION_LACKS_STOCK"),
    merged: parcels.some(({ items }) => items.length > 1),
    "refund-shipped": parcels.some(
      (p) => p.o.status === "REFUNDED" && p.dates[1],
    ),
  };
  for (const [label, hit] of Object.entries(labels)) {
    if (hit) {
      w.collect(label);
    }
  }
};

const parcelsTest = (moving: boolean, id: string, description: string) =>
  test<Act, State, Hosts>({
    id,
    description,
    cover: moving
      ? { "move-race": 5, "double-move": 3, merged: 10, "move-short": 10 }
      : { "double-advance": 5, "advance-refund": 10, "refund-shipped": 5 },
    maxSteps: 12,
    concurrency: 2,
    hosts: { shop: shopHost },
    state: () => ({ round: { step: 0, replies: [] } }),
    choices: (w) => choicesOf(w.snapshots.shop, w.apps.shop, moving),
    act: send,
    reply: (w, _sent, raw) => record(w, raw as Reply),
    check: checkParcels,
  });

export default parcelsTest(
  false,
  "parcels-lifecycle",
  "Parcels keep their shape, stock and views to the end.",
);

export const moves = parcelsTest(
  true,
  "parcels-moves",
  "A moved parcel takes exactly its items and their stock.",
);
