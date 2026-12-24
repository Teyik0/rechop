import type {
  CheckWorld,
  Choice,
  DeepReadonly,
  World,
} from "@anomaly/tear/mbt";
import { assert, choice, expect, host, test } from "@anomaly/tear/mbt";

import type { MerchantApi } from "./clients";
import { newMerchant, newShopper, query } from "./clients";
import {
  fillCart,
  homeOf,
  newLocation,
  newShop,
  newSingle,
  sendStock,
  waitForShelf,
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
import type { Round } from "./rounds";
import { newRound, roundOf, startRound } from "./rounds";

const { LOCALE, shippingAddress } = await import("../utils/helper");

const ITEMS = ["p", "r"] as const;
type Item = (typeof ITEMS)[number];
type Act =
  | { op: "buy"; store: 0 | 1; item: Item }
  | { op: "cancel"; orderId: string }
  | { op: "transfer"; item: Item; from: string; to: string }
  | { op: "sell"; store: 0 | 1; locations: string[]; version: number }
  | { op: "carry"; carried: boolean; version: number }
  | { op: "low"; lowStockAt: number };
type Reply = Act & Outcome;

type Shelf = Awaited<ReturnType<typeof readShelf>>;
interface Snap {
  drifts: Record<string, string>;
  everywhere: { id: string; state: string | null }[];
  levels: Record<Item, { locationId: string; quantity: number }[]>;
  orders: { id: string; status: string }[];
  shelves: { 0: Shelf; 1: Shelf };
  stocks: Record<Item, { state: string; quantity: number }>;
}
interface State {
  carried: boolean;
  round: Round<Reply, null>;
}
type Hosts = { shop: typeof shop };

const openShelves = async () => {
  const { api } = await newMerchant();
  const main = await homeOf(api);
  const a = await newLocation(api);
  const shops = [
    await newShop(api, { locations: [main] }),
    await newShop(api, { locations: [a] }),
  ] as const;
  const prices = { [shops[0].id]: 1000, [shops[1].id]: 1200 };
  const items = {
    p: await newSingle(api, { prices, quantity: 4, locationId: main }),
    r: await newSingle(api, { prices, quantity: 3, locationId: main }),
  };
  const one = { from: main, to: a, quantity: 1 };
  await Promise.all(
    ITEMS.map((item) => sendStock(api, items[item].inventoryId, one)),
  );
  const buyerOf = async (store: 0 | 1, item: Item) => {
    const buyer = await newShopper(shops[store]);
    await fillCart(buyer, [{ variantId: items[item].variantId, quantity: 1 }]);
    return buyer;
  };
  const buyers = [
    { p: await buyerOf(0, "p"), r: await buyerOf(0, "r") },
    { p: await buyerOf(1, "p"), r: await buyerOf(1, "r") },
  ] as const;
  const baseline = await driftBaseline();
  return { api, baseline, buyers, ids: { main, a }, items, shops };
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
    locations: [...store.data.locations],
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
    return app.buyers[a.store][a.item].checkout.post(
      { shippingAddress },
      query,
    );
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
  if (a.op === "low") {
    return app.api
      .inventories({ id: app.items.p.inventoryId })
      .patch({ lowStockAt: a.lowStockAt });
  }
  const r = [app.items.r.productId];
  const body =
    a.op === "sell"
      ? { locations: a.locations }
      : { products: a.carried ? { add: r } : { remove: r } };
  return app.api
    .stores({ storeId: app.shops[a.op === "sell" ? a.store : 0].id })
    .patch(body, { headers: { "x-version": a.version } });
};

const shop = host<App, Act, Reply, Snap>({
  open: openShelves,
  async act(app, a) {
    const { error, status } = await call(app, a);
    return { ...a, status, code: codeOf(error) };
  },
  async observe(app) {
    const shelves = {
      0: await readShelf(app.api, app.shops[0].id),
      1: await readShelf(app.api, app.shops[1].id),
    };
    const [orders, everywhere] = await Promise.all([
      app.api.orders.get({ query: { take: 100 } }),
      app.api.products.get(query),
    ]);
    assert(orders.data, "read-orders", JSON.stringify(orders.error?.value));
    assert(everywhere.data, "read-products", "");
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

type Weigh = (a: Act) => number;
const choices = (w: World<State, Hosts>, weigh: Weigh): Choice<Act>[] => {
  const s = w.snapshots.shop;
  const { ids, items } = w.apps.shop;
  const sold = (store: 0 | 1, item: Item) =>
    ["in", "low"].includes(
      s.shelves[store].shown[items[item].productId] ?? "out",
    );
  const lists = [
    [[ids.main], [ids.a]],
    [[ids.a], [ids.a, ids.main]],
  ] as const;
  const acts: Act[] = [
    ...([0, 1] as const).flatMap((store) =>
      ITEMS.filter((item) => sold(store, item)).map((item): Act => ({
        op: "buy",
        store,
        item,
      })),
    ),
    ...s.orders
      .filter(({ status }) => status === "PENDING")
      .map(({ id }): Act => ({ op: "cancel", orderId: id })),
    ...ITEMS.flatMap((item) =>
      s.levels[item]
        .filter(({ quantity }) => quantity > 0)
        .map(({ locationId: from }): Act => {
          const to = from === ids.a ? ids.main : ids.a;
          return { op: "transfer", item, from, to };
        }),
    ),
    ...([0, 1] as const).flatMap((store): Act[] => {
      const { locations, version } = s.shelves[store];
      return lists[store]
        .filter((list) => list.join() !== locations.join())
        .map((list) => ({ op: "sell", store, locations: [...list], version }));
    }),
    {
      op: "carry",
      carried: !w.state.carried,
      version: s.shelves[0].version,
    },
    { op: "low", lowStockAt: s.stocks.p.quantity },
  ];
  return acts.map((a) => choice<Act>(a, weigh(a)));
};

const checkShelf = (
  s: DeepReadonly<Snap>,
  index: 0 | 1,
  app: DeepReadonly<App>,
  carried: boolean,
) => {
  const shelf = s.shelves[index];
  for (const item of ITEMS) {
    const row = shelf.rows.find(({ id }) => id === app.items[item].productId);
    assert(row, "shelf-row-listed", item);
    const free = s.levels[item]
      .filter(({ locationId }) => shelf.locations.includes(locationId))
      .reduce((sum, { quantity }) => sum + quantity, 0);
    expect(
      { total: row.total, lowest: row.lowest },
      "shelf-row-holds-store-levels",
    ).toEqual({ total: free, lowest: free });
    const sells = index === 1 || item === "p" || carried;
    expect(row.carried, "shelf-row-carried-as-set").toEqual(sells);
    expect(shelf.shown[row.id] ?? null, "shop-list-shows-row-state").toEqual(
      row.state,
    );
    const [{ state }, seen] = [row, JSON.stringify({ row, free })];
    assert(sells === (state !== null), "shelf-row-state-when-sold", seen);
    const right = state === null || (state === "out") === (free === 0);
    assert(right, "shelf-row-out-when-store-empty", seen);
  }
  const count = (state: string) =>
    shelf.rows.filter((row) => row.state === state).length;
  expect(shelf.counted, "shelf-counters-match-rows").toEqual({
    low: count("low"),
    out: count("out"),
    preparing: false,
  });
};

const UNSOLD = "VARIANT_NOT_AVAILABLE";
const STALE = { status: 409, code: "VERSION_CONFLICT" };
const RIVALS: Partial<Record<Act["op"], string>> = {
  sell: "checkout-vs-locations-edit",
  carry: "checkout-vs-assortment",
};
const contended = (buy: DeepReadonly<Reply>, rival: DeepReadonly<Reply>) =>
  buy.op === "buy" &&
  ((rival.op === "sell" && buy.store === rival.store) ||
    (rival.op === "carry" && buy.store === 0 && buy.item === "r"));
const ODDS: Record<string, number> = { buy: 4, sell: 8, transfer: 3 };

const base = {
  maxSteps: 12,
  concurrency: 2,
  hosts: { shop },
  state: (): State => ({ carried: true, round: newRound() }),
  act(w: World<State, Hosts>, a: Act) {
    startRound(w, null);
    w.hosts.shop.send(a);
  },
  reply(w: World<State, Hosts>, _sent: unknown, raw: unknown) {
    const r = raw as Reply;
    w.state.round.replies.push(r);
    if (r.op === "carry" && r.status === 200) {
      w.state.carried = r.carried;
    }
    const refused = (status: number, ...codes: string[]) =>
      r.status === status && codes.includes(r.code ?? "");
    const allowed = {
      buy:
        r.status === 201 ||
        refused(409, "INSUFFICIENT_STOCK", UNSOLD, OVERLAPPED),
      cancel: r.status === 200 || refused(409, "INVALID_STATUS_TRANSITION"),
      transfer: r.status === 200 || refused(409, "INSUFFICIENT_STOCK"),
      sell: r.status === 200 || refused(409, "VERSION_CONFLICT"),
      carry: r.status === 200 || refused(409, "VERSION_CONFLICT"),
      low: r.status === 200,
    }[r.op];
    assert(allowed, `${r.op}-outcome`, JSON.stringify(r));
  },
  check(w: CheckWorld<DeepReadonly<State>, Hosts>) {
    const s = w.snapshots.shop;
    assertNoDrift(s.drifts);
    checkShelf(s, 0, w.apps.shop, w.state.carried);
    checkShelf(s, 1, w.apps.shop, w.state.carried);
    for (const item of ITEMS) {
      const { productId } = w.apps.shop.items[item];
      const row = s.everywhere.find(({ id }) => id === productId);
      expect(row?.state, "product-state-is-stock-state").toEqual(
        s.stocks[item].state,
      );
    }
    const { of, replies } = roundOf(w);
    const ops = replies.map(({ op }) => op);
    assert(
      ops.includes("carry") || replies.every(({ code }) => code !== UNSOLD),
      "unsold-only-while-dropped",
      JSON.stringify(replies),
    );
    onePerCustomer(of("buy"), (r) => r.op === "buy" && `${r.store}${r.item}`);
    const [buy] = of("buy");
    const edits = of("sell", "carry").filter(
      (r) => r.op === "carry" || (r.op === "sell" && r.store === 0),
    );
    for (const rival of replies) {
      if (buy && contended(buy, rival)) {
        w.collect(RIVALS[rival.op] ?? rival.op);
      }
    }
    if (of("transfer").length && of("sell").length) {
      w.collect("transfer-vs-locations-edit");
    }
    if (edits.length === 2) {
      assertOneWinner(edits, STALE, "store-edit-one-winner");
    }
  },
};

export default test<Act, State, Hosts>({
  ...base,
  id: "shelves-follow-locations",
  description:
    "Each store's rows, shop list and counters show what its locations hold, after any race of stock and locations.",
  cover: {
    "checkout-vs-locations-edit": 10,
    "transfer-vs-locations-edit": 10,
  },
  choices: (w) => choices(w, ({ op }) => ODDS[op] ?? 1),
});

export const assortment = test<Act, State, Hosts>({
  ...base,
  id: "shelves-follow-assortment",
  description:
    "A product dropped from a store and added back shows and sells there as set, whatever is bought at once.",
  cover: { "checkout-vs-assortment": 20 },
  choices: (w) =>
    choices(w, (a) =>
      a.op === "carry" || (a.op === "buy" && a.store === 0 && a.item === "r")
        ? 8
        : 1,
    ),
});
