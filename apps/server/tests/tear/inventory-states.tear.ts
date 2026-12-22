import type { Choice, DeepReadonly, World } from "@anomaly/tear/mbt";
import { assert, choice, expect, host, test } from "@anomaly/tear/mbt";

import type { MerchantApi } from "./clients";
import { newMerchant, newShopper, query } from "./clients";
import {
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
import type { Round } from "./rounds";
import { newRound, roundOf, startRound } from "./rounds";

const STOCKS = ["s", "t"] as const;
type Stock = (typeof STOCKS)[number];
const PER_UNIT = [1, 3, 5];
const STALE = { status: 409, code: "VERSION_CONFLICT" };
const RANK: Record<string, number> = { out: 0, low: 1, in: 2 };
type Act = { short?: boolean } & (
  | { op: "adjust"; stock: Stock; at: string; delta: 1 | -1 }
  | { op: "transfer"; stock: Stock; from: string; to: string }
  | { op: "low"; stock: Stock; lowStockAt: number }
  | { op: "perUnit"; quantityPerUnit: number; version: number }
);
type Reply = Act & Outcome;

interface Snap {
  drifts: Record<string, string>;
  lists: Record<string, Awaited<ReturnType<typeof readList>>>;
  stocks: Record<Stock, Awaited<ReturnType<typeof readStock>>>;
  version: number;
}
interface State {
  round: Round<Reply, Snap>;
}
type Hosts = { stock: typeof stock };

const openStocks = async () => {
  const { api } = await newMerchant();
  const { locationId: main } = await homeOf(api);
  const far = await newLocation(api);
  const shop = await newShop(api, {
    stockPoolId: await newPool(api, [main, far]),
  });
  const own = await newSingle(api, {
    prices: {},
    quantity: 6,
    locationId: main,
    status: "DRAFT",
  });
  await sendStock(api, own.inventoryId, { from: main, to: far, quantity: 2 });
  const sold = await newSingle(api, {
    prices: { [shop.id]: 1000 },
    quantity: 2,
    locationId: main,
  });
  await placeOrder(await newShopper(shop), [
    { variantId: sold.variantId, quantity: 1 },
  ]);
  const baseline = await driftBaseline();
  const ids = { s: own.inventoryId, t: sold.inventoryId };
  return { api, baseline, ids, locations: [main, far], own };
};
type App = Awaited<ReturnType<typeof openStocks>>;

const readStock = async (api: MerchantApi, id: string) => {
  const one = api.inventories({ id });
  const [stock, levels, users] = await Promise.all([
    one.get(),
    one.levels.get(),
    one.products.get({ query: {} }),
  ]);
  assert(stock.data && levels.data && users.data, "read-stock", id);
  const { quantity, reserved, lowStockAt, state } = stock.data;
  return {
    id,
    quantity,
    reserved,
    lowStockAt,
    state,
    minPerUnit: users.data.length
      ? Math.min(...users.data.map(({ minPerUnit }) => minPerUnit))
      : 1,
    levels: levels.data.map((level) => ({
      locationId: level.locationId,
      onHand: level.onHand,
      reserved: level.reserved,
      quantity: level.quantity,
    })),
  };
};

const readList = async (api: MerchantApi, locationId?: string) => {
  const [list, facets] = await Promise.all([
    api.inventories.get({ query: { locationId, sortBy: "level", take: 25 } }),
    api.inventories.facets.get({ query: { locationId } }),
  ]);
  assert(list.data && facets.data, "read-list", locationId ?? "all");
  return {
    rows: list.data.map(({ id, quantity, state }) => ({ id, quantity, state })),
    facets: facets.data.state,
  };
};

const call = (app: App, a: Act) => {
  if (a.op === "perUnit") {
    const { productId, variantId: id, inventoryId } = app.own;
    const link = { inventoryId, quantityPerUnit: a.quantityPerUnit };
    return app.api
      .products({ id: productId })
      .patch(
        { variants: { update: [{ id, stock: [link] }] } },
        { headers: { "x-version": a.version } },
      );
  }
  const one = app.api.inventories({ id: app.ids[a.stock] });
  if (a.op === "transfer") {
    return one.transfers.post({ from: a.from, to: a.to, quantity: 1 });
  }
  return one.patch(
    a.op === "low"
      ? { lowStockAt: a.lowStockAt }
      : { adjust: a.delta, locationId: a.at },
  );
};

const stock = host<App, Act, Reply, Snap>({
  open: openStocks,
  async act(app, a) {
    const { error, status } = await call(app, a);
    return { ...a, status, code: codeOf(error) };
  },
  async observe(app) {
    const keys = ["all", ...app.locations];
    const [s, t, product, lists] = await Promise.all([
      readStock(app.api, app.ids.s),
      readStock(app.api, app.ids.t),
      app.api.products({ id: app.own.productId }).get(query),
      Promise.all(
        keys.map(async (key) => {
          const at = key === "all" ? undefined : key;
          return [key, await readList(app.api, at)] as const;
        }),
      ),
    ]);
    assert(product.data, "read-product", JSON.stringify(product.error?.value));
    return {
      stocks: { s, t },
      version: product.data.version,
      lists: Object.fromEntries(lists),
      drifts: await readDrifts(app.baseline),
    };
  },
});

const choices = (w: World<State, Hosts>): Choice<Act>[] => {
  const s = w.snapshots.stock;
  const [main = "", far = ""] = w.apps.stock.locations;
  const perUnit =
    PER_UNIT[(PER_UNIT.indexOf(s.stocks.s.minPerUnit) + 1) % PER_UNIT.length] ??
    1;
  return [
    ...STOCKS.flatMap((name) => {
      const lowStockAt = s.stocks[name].lowStockAt === 2 ? 4 : 2;
      return [
        choice<Act>({ op: "low", stock: name, lowStockAt }, 3),
        ...s.stocks[name].levels.flatMap(({ locationId: at, quantity }) => {
          const to = at === main ? far : main;
          const [stocked, short] = [{ stock: name, at }, quantity < 1];
          return [
            choice<Act>({ op: "adjust", ...stocked, delta: 1 }),
            choice<Act>({ op: "adjust", ...stocked, delta: -1, short }),
            choice<Act>({ op: "transfer", stock: name, from: at, to, short }),
          ];
        }),
      ];
    }),
    choice<Act>(
      { op: "perUnit", quantityPerUnit: perUnit, version: s.version },
      4,
    ),
  ];
};

const checkState = (
  where: string,
  quantity: number,
  state: string,
  { minPerUnit, lowStockAt }: { minPerUnit: number; lowStockAt: number },
) => {
  const seen = JSON.stringify({
    where,
    quantity,
    state,
    minPerUnit,
    lowStockAt,
  });
  assert(
    (state === "out") === quantity < minPerUnit,
    "out-below-one-sale",
    seen,
  );
  assert(state !== "in" || quantity > lowStockAt, "in-above-alert", seen);
};

const checkLists = (
  s: DeepReadonly<Snap>,
  { before, replies }: ReturnType<typeof roundOf<Reply, DeepReadonly<Snap>>>,
  main: string | undefined,
) => {
  const done = replies.filter(({ code }) => code === null);
  for (const [where, { rows, facets }] of Object.entries(s.lists)) {
    const ranks = rows.map(({ state }) => RANK[state] ?? -1);
    expect(ranks, "level-sort-out-then-low").toEqual(
      ranks.toSorted((a, b) => a - b),
    );
    const count = (state: string) =>
      rows.filter((row) => row.state === state).length;
    expect(facets, "facets-count-rows").toEqual({
      all: rows.length,
      out: count("out"),
      low: count("low"),
    });
    for (const name of STOCKS) {
      const one = s.stocks[name];
      const row = rows.find(({ id }) => id === one.id);
      const level = one.levels.find(({ locationId }) => locationId === where);
      if (where === "all") {
        expect(row, "list-row-is-stock").toEqual({
          id: one.id,
          quantity: one.quantity,
          state: one.state,
        });
        continue;
      }
      const { quantity = 0, onHand = 0 } = level ?? {};
      const was = before?.lists[where]?.rows.some(({ id }) => id === one.id);
      const came = done.some(
        (r) =>
          (r.op === "adjust" && r.stock === name && r.at === where) ||
          (r.op === "transfer" && r.stock === name && r.to === where),
      );
      const listed = where === main || (before ? was || came : onHand > 0);
      expect(row?.quantity ?? null, "location-row-is-level").toEqual(
        listed ? quantity : null,
      );
      if (row) {
        checkState(where, row.quantity, row.state, one);
      }
    }
  }
};

const checkWrites = (
  s: DeepReadonly<Snap>,
  before: DeepReadonly<Snap>,
  replies: readonly DeepReadonly<Reply>[],
) => {
  const done = replies.filter(({ code }) => code === null);
  for (const r of replies) {
    assert(
      done.includes(r) ? !r.short || replies.length > 1 : r.short || replies[1],
      "refused-when-short-or-raced",
      JSON.stringify(replies),
    );
    assert(
      r.op !== "adjust" || r.delta < 0 || done.includes(r),
      "added-stock-never-refused",
      JSON.stringify(r),
    );
  }
  for (const name of STOCKS) {
    const mine = done.filter((r) => "stock" in r && r.stock === name);
    const low = mine.find((r) => r.op === "low");
    expect(s.stocks[name].lowStockAt, "alert-is-what-was-sent").toEqual(
      low?.op === "low" ? low.lowStockAt : before.stocks[name].lowStockAt,
    );
  }
  const links = done.flatMap((r) => (r.op === "perUnit" ? [r] : []));
  expect(s.stocks.s.minPerUnit, "per-unit-is-what-was-sent").toEqual(
    links[0]?.quantityPerUnit ?? before.stocks.s.minPerUnit,
  );
};

export default test<Act, State, Hosts>({
  id: "inventory-states-shown",
  description:
    "Every list, sort and counter shows a stock's state, out below what one sale takes and low at its alert.",
  maxSteps: 12,
  concurrency: 2,
  cover: { "per-unit-vs-stock-move": 10, "alert-vs-stock-move": 5 },
  hosts: { stock },
  state: () => ({ round: newRound() }),
  choices,
  act(w, a) {
    startRound(w, w.snapshots.stock);
    w.hosts.stock.send(a);
  },
  reply(w, _sent, raw) {
    const r = raw as Reply;
    w.state.round.replies.push(r);
    const short = r.status === 409 && r.code === "INSUFFICIENT_STOCK";
    const allowed = {
      adjust: r.status === 200 || short,
      transfer: r.status === 200 || short,
      low: r.status === 200,
      perUnit:
        r.status === 200 || (r.status === 409 && r.code === "VERSION_CONFLICT"),
    }[r.op];
    assert(allowed, `${r.op}-outcome`, JSON.stringify(r));
  },
  check(w) {
    const s = w.snapshots.stock;
    assertNoDrift(s.drifts);
    for (const name of STOCKS) {
      const one = s.stocks[name];
      const sum = (key: "quantity" | "reserved") =>
        one.levels.reduce((total, level) => total + level[key], 0);
      expect(
        { quantity: one.quantity, reserved: one.reserved },
        "stock-is-sum-of-levels",
      ).toEqual({
        quantity: sum("quantity"),
        reserved: sum("reserved"),
      });
      checkState("all", one.quantity, one.state, one);
    }
    const round = roundOf(w);
    const { before, of, replies } = round;
    checkLists(s, round, w.apps.stock.locations[0]);
    if (!before) {
      return;
    }
    checkWrites(s, before, replies);
    const links = of("perUnit");
    if (links.length === 2) {
      assertOneWinner(links, STALE, "per-unit-one-winner");
    }
    const [moved] = of("adjust", "transfer");
    if (moved && "stock" in moved && moved.stock === "s" && !moved.short) {
      if (links.length) {
        w.collect("per-unit-vs-stock-move");
      }
      if (of("low").some((r) => r.op === "low" && r.stock === "s")) {
        w.collect("alert-vs-stock-move");
      }
    }
  },
});
