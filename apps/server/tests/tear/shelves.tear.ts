import type { Choice, DeepReadonly, World } from "@anomaly/tear/mbt";
import { assert, choice, expect, host, test } from "@anomaly/tear/mbt";

import type { MerchantApi } from "./clients";
import { newMerchant, newShopper, query } from "./clients";
import { newShop, newSingle, uniqueName, waitForShelf } from "./fixtures";
import type { Outcome } from "./invariants";
import {
  assertNoDrift,
  assertOneWinner,
  codeOf,
  driftBaseline,
  readDrifts,
} from "./invariants";

const { LOCALE, shippingAddress } = await import("../utils/helper");

const ITEMS = ["p", "r"] as const;
type Item = (typeof ITEMS)[number];
type Act =
  | { op: "buy"; store: 0 | 1; item: Item }
  | { op: "cancel"; orderId: string }
  | { op: "transfer"; item: Item; from: string; to: string }
  | { op: "pool"; locations: string[] }
  | { op: "move"; poolId: string; version: number }
  | { op: "carry"; carried: boolean; version: number }
  | { op: "low"; lowStockAt: number };
interface Reply extends Outcome {
  op: Act["op"];
}

type Shelf = Awaited<ReturnType<typeof readShelf>>;
interface Snap {
  drifts: Record<string, string>;
  everywhere: { id: string; state: string | null }[];
  levels: Record<Item, { locationId: string; quantity: number }[]>;
  orders: { id: string; status: string }[];
  pools: Record<string, string[]>;
  shelves: { 0: Shelf; 1: Shelf };
  stocks: Record<Item, { state: string; quantity: number }>;
}
interface State {
  carried: boolean;
  round: { step: number; replies: Reply[] };
}
type Hosts = { shop: typeof shop };

const openShelves = async () => {
  const { api } = await newMerchant();
  const [locations, pools] = await Promise.all([
    api.locations.get(),
    api.pools.get(),
  ]);
  const main = locations.data?.[0]?.id;
  const home = pools.data?.[0]?.id;
  if (!(main && home)) {
    throw new Error("openShelves: no first location or pool");
  }
  const made = await api.locations.post({ name: uniqueName("loc") });
  if (made.error) {
    throw new Error(`location: ${JSON.stringify(made.error.value)}`);
  }
  const a = made.data.id;
  const own = await api.pools.post({
    name: uniqueName("pool"),
    locations: [a],
  });
  if (own.error) {
    throw new Error(`pool: ${JSON.stringify(own.error.value)}`);
  }
  const shops = [
    await newShop(api, { stockPoolId: home }),
    await newShop(api, { stockPoolId: own.data.id }),
  ] as const;
  const prices = { [shops[0].id]: 1000, [shops[1].id]: 1200 };
  const items = {
    p: await newSingle(api, { prices, quantity: 4, locationId: main }),
    r: await newSingle(api, { prices, quantity: 2, locationId: main }),
  };
  for (const item of ITEMS) {
    // biome-ignore lint/performance/noAwaitInLoops: one transfer per stock, in turn
    const moved = await api
      .inventories({ id: items[item].inventoryId })
      .transfers.post({ from: main, to: a, quantity: 1 });
    if (moved.error) {
      throw new Error(`transfer: ${JSON.stringify(moved.error.value)}`);
    }
  }
  const buyers = [
    await newShopper(shops[0]),
    await newShopper(shops[1]),
  ] as const;
  const baseline = await driftBaseline();
  const ids = { home, own: own.data.id, main, a };
  return { api, baseline, buyers, ids, items, shops };
};
type App = Awaited<ReturnType<typeof openShelves>>;

const readShelf = async (api: MerchantApi, storeId: string) => {
  await waitForShelf(api, storeId);
  const [store, rows, facets, shown] = await Promise.all([
    api.stores({ storeId }).get(),
    api.products.get({ query: { locale: LOCALE, storeId } }),
    api.products.facets.get({ query: { locale: LOCALE, storeId } }),
    api.stores({ storeId }).products.get(query),
  ]);
  assert(store.data, "read-store", JSON.stringify(store.error?.value));
  assert(rows.data, "read-rows", JSON.stringify(rows.error?.value));
  assert(facets.data, "read-facets", JSON.stringify(facets.error?.value));
  assert(shown.data, "read-shop-list", JSON.stringify(shown.error?.value));
  return {
    poolId: store.data.stockPoolId,
    version: store.data.version,
    rows: rows.data.map((row) => ({
      id: row.id,
      carried: row.carried,
      state: row.stockState,
      total: row.totalStock,
      lowest: row.lowestStock?.available ?? null,
    })),
    counted: {
      low: facets.data.stock.low.count,
      out: facets.data.stock.out.count,
      preparing: facets.data.preparing,
    },
    shown: Object.fromEntries(shown.data.map((p) => [p.id, p.stockState])),
  };
};

const call = (app: App, a: Act) => {
  if (a.op === "buy") {
    const items = [{ variantId: app.items[a.item].variantId, quantity: 1 }];
    return app.buyers[a.store].order({ items, shippingAddress });
  }
  if (a.op === "cancel") {
    return app.api
      .orders({ id: a.orderId })
      .status.patch({ status: "CANCELLED" });
  }
  if (a.op === "transfer") {
    return app.api
      .inventories({ id: app.items[a.item].inventoryId })
      .transfers.post({ from: a.from, to: a.to, quantity: 1 });
  }
  if (a.op === "pool") {
    return app.api
      .pools({ stockPoolId: app.ids.own })
      .patch({ locations: a.locations });
  }
  if (a.op === "low") {
    return app.api
      .inventories({ id: app.items.p.inventoryId })
      .patch({ lowStockAt: a.lowStockAt });
  }
  const r = [app.items.r.productId];
  const body =
    a.op === "move"
      ? { stockPoolId: a.poolId }
      : { products: a.carried ? { add: r } : { remove: r } };
  return app.api
    .stores({ storeId: app.shops[0].id })
    .patch(body, { headers: { "x-version": a.version } });
};

const shop = host<App, Act, Reply, Snap>({
  open: openShelves,
  async act(app, a) {
    const { error, status } = await call(app, a);
    return { op: a.op, status, code: codeOf(error) };
  },
  async observe(app) {
    const shelves = {
      0: await readShelf(app.api, app.shops[0].id),
      1: await readShelf(app.api, app.shops[1].id),
    };
    const [pools, orders, everywhere] = await Promise.all([
      app.api.pools.get(),
      app.api.orders.get({ query: { take: 100 } }),
      app.api.products.get(query),
    ]);
    assert(pools.data, "read-pools", JSON.stringify(pools.error?.value));
    assert(orders.data, "read-orders", JSON.stringify(orders.error?.value));
    assert(
      everywhere.data,
      "read-products",
      JSON.stringify(everywhere.error?.value),
    );
    const stockOf = async (item: Item) => {
      const stock = app.api.inventories({ id: app.items[item].inventoryId });
      const [one, levels] = await Promise.all([
        stock.get(),
        stock.levels.get(),
      ]);
      assert(one.data && levels.data, "read-stock", item);
      return {
        stock: { state: one.data.state, quantity: one.data.quantity },
        levels: levels.data.map(({ locationId, quantity }) => ({
          locationId,
          quantity,
        })),
      };
    };
    const [p, r] = await Promise.all([stockOf("p"), stockOf("r")]);
    return {
      shelves,
      pools: Object.fromEntries(
        pools.data.map(({ id, locations }) => [id, [...locations]]),
      ),
      orders: orders.data.map(({ id, status }) => ({ id, status })),
      everywhere: everywhere.data.map(({ id, stockState }) => ({
        id,
        state: stockState,
      })),
      stocks: { p: p.stock, r: r.stock },
      levels: { p: p.levels, r: r.levels },
      drifts: await readDrifts(app.baseline),
    };
  },
});

const choices = (w: World<State, Hosts>): Choice<Act>[] => {
  const s = w.snapshots.shop;
  const { ids, items } = w.apps.shop;
  const first = s.shelves[0];
  const sold = (store: 0 | 1, item: Item) =>
    s.shelves[store].shown[items[item].productId] !== undefined;
  const pooled = s.pools[ids.own]?.length === 1 ? [ids.a, ids.main] : [ids.a];
  const other = first.poolId === ids.home ? ids.own : ids.home;
  const { version } = first;
  return [
    ...([0, 1] as const).flatMap((store) =>
      ITEMS.filter((item) => sold(store, item)).map((item) =>
        choice<Act>({ op: "buy", store, item }, 2),
      ),
    ),
    ...s.orders.flatMap(({ id, status }) =>
      status === "PENDING" ? [choice<Act>({ op: "cancel", orderId: id })] : [],
    ),
    ...ITEMS.flatMap((item) =>
      s.levels[item].flatMap(({ locationId, quantity }) =>
        quantity > 0
          ? [
              choice<Act>({
                op: "transfer",
                item,
                from: locationId,
                to: locationId === ids.a ? ids.main : ids.a,
              }),
            ]
          : [],
      ),
    ),
    choice<Act>({ op: "pool", locations: pooled }, 3),
    choice<Act>({ op: "move", poolId: other, version }, 2),
    choice<Act>({ op: "carry", carried: !w.state.carried, version }, 2),
    choice<Act>({ op: "low", lowStockAt: s.stocks.p.quantity }),
  ];
};

const checkShelf = (
  s: DeepReadonly<Snap>,
  index: 0 | 1,
  app: DeepReadonly<App>,
  carried: boolean,
) => {
  const shelf = s.shelves[index];
  const pool = s.pools[shelf.poolId] ?? [];
  for (const item of ITEMS) {
    const row = shelf.rows.find(({ id }) => id === app.items[item].productId);
    assert(row, "shelf-row-listed", item);
    const free = s.levels[item]
      .filter(({ locationId }) => pool.includes(locationId))
      .reduce((sum, { quantity }) => sum + quantity, 0);
    expect(
      { total: row.total, lowest: row.lowest },
      "shelf-row-holds-pool-levels",
    ).toEqual({ total: free, lowest: free });
    const sells = index === 1 || item === "p" || carried;
    expect(row.carried, "shelf-row-carried-as-set").toEqual(sells);
    expect(shelf.shown[row.id] ?? null, "shop-list-shows-row-state").toEqual(
      row.state,
    );
    assert(
      sells === (row.state !== null),
      "shelf-row-state-when-sold",
      JSON.stringify(row),
    );
    assert(
      row.state === null || (row.state === "out") === (free === 0),
      "shelf-row-out-when-pool-empty",
      JSON.stringify({ row, free }),
    );
  }
  const count = (state: string) =>
    shelf.rows.filter((row) => row.state === state).length;
  expect(shelf.counted, "shelf-counters-match-rows").toEqual({
    low: count("low"),
    out: count("out"),
    preparing: false,
  });
};

// A buy loses its product to an assortment edit at the checkout, or at the cart before it.
const UNSOLD = "VARIANT_NOT_AVAILABLE";
const STALE = { status: 409, code: "VERSION_CONFLICT" };
const RACES: Record<string, [Act["op"], Act["op"]]> = {
  "checkout-vs-store-move": ["buy", "move"],
  "checkout-vs-pool-edit": ["buy", "pool"],
  "checkout-vs-assortment": ["buy", "carry"],
  "transfer-vs-pool-edit": ["transfer", "pool"],
};

export default test<Act, State, Hosts>({
  id: "shelves-follow-pools",
  description:
    "Each store's rows, shop list and counters show what its pool's locations hold, after any race of stock, pools and assortment.",
  maxSteps: 8,
  concurrency: 2,
  cover: {
    "checkout-vs-store-move": 10,
    "checkout-vs-pool-edit": 10,
    "checkout-vs-assortment": 5,
    "transfer-vs-pool-edit": 10,
  },
  hosts: { shop },
  state: () => ({
    carried: true,
    round: { step: 0, replies: [] },
  }),
  choices,
  act(w, a) {
    if (w.state.round.step !== w.step) {
      w.state.round = { step: w.step, replies: [] };
    }
    w.hosts.shop.send(a);
  },
  reply(w, sent, raw) {
    const r = raw as Reply;
    w.state.round.replies.push(r);
    if (sent.action.op === "carry" && r.status === 200) {
      w.state.carried = sent.action.carried;
    }
    const refused = (status: number, ...codes: string[]) =>
      r.status === status && codes.includes(r.code ?? "");
    const allowed = {
      buy:
        r.status === 201 ||
        refused(409, "INSUFFICIENT_STOCK", UNSOLD) ||
        refused(422, "PATCH_REJECTED"),
      cancel: r.status === 200 || refused(409, "INVALID_STATUS_TRANSITION"),
      transfer: r.status === 200 || refused(409, "INSUFFICIENT_STOCK"),
      pool: r.status === 200,
      move: r.status === 200 || refused(409, "VERSION_CONFLICT"),
      carry: r.status === 200 || refused(409, "VERSION_CONFLICT"),
      low: r.status === 200,
    }[r.op];
    assert(allowed, `${r.op}-outcome`, JSON.stringify(r));
  },
  check(w) {
    const s = w.snapshots.shop;
    assertNoDrift(s.drifts);
    checkShelf(s, 0, w.apps.shop, w.state.carried);
    checkShelf(s, 1, w.apps.shop, w.state.carried);
    for (const item of ITEMS) {
      const row = s.everywhere.find(
        ({ id }) => id === w.apps.shop.items[item].productId,
      );
      expect(row?.state, "product-state-is-stock-state").toEqual(
        s.stocks[item].state,
      );
    }
    const { round } = w.state;
    if (round.step !== w.step) {
      return;
    }
    const ops = round.replies.map(({ op }) => op);
    const gone = round.replies.some(
      ({ code }) => code === UNSOLD || code === "PATCH_REJECTED",
    );
    assert(
      !gone || ops.includes("carry"),
      "unsold-only-while-dropped",
      JSON.stringify(round),
    );
    for (const [label, [one, other]] of Object.entries(RACES)) {
      if (ops.includes(one) && ops.includes(other)) {
        w.collect(label);
      }
    }
    const edits = round.replies.filter(
      ({ op }) => op === "move" || op === "carry",
    );
    if (edits.length === 2) {
      assertOneWinner(edits, STALE, "store-edit-one-winner");
    }
  },
});
