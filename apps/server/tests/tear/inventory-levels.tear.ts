import type { Choice, DeepReadonly, World } from "@anomaly/tear/mbt";
import { assert, choice, expect, host, test } from "@anomaly/tear/mbt";

import type { MerchantApi } from "./clients";
import { newMerchant } from "./clients";
import { newSingle, uniqueName } from "./fixtures";
import type { Outcome } from "./invariants";
import {
  assertNoDrift,
  assertOneWinner,
  codeOf,
  driftBaseline,
  readDrifts,
} from "./invariants";

const STOCKS = ["s", "t"] as const;
type Stock = (typeof STOCKS)[number];
const PER_UNIT = [1, 3, 5];
const RANK: Record<string, number> = { out: 0, low: 1, in: 2 };
type Act =
  | { op: "adjust"; stock: Stock; at: string; delta: 1 | -1 }
  | { op: "count"; stock: Stock; at: string; count: number }
  | { op: "transfer"; stock: Stock; from: string; to: string }
  | { op: "low"; stock: Stock; lowStockAt: number }
  | { op: "perUnit"; quantityPerUnit: number; version: number };
interface Reply extends Outcome {
  op: Act["op"];
}

interface Snap {
  drifts: Record<string, string>;
  lists: Record<string, Awaited<ReturnType<typeof readList>>>;
  stocks: Record<Stock, Awaited<ReturnType<typeof readStock>>>;
  version: number;
}
interface State {
  round: { step: number; before: Snap | null; sent: Act[]; replies: Reply[] };
}
type Hosts = { stock: typeof stock };

const openStocks = async () => {
  const { api } = await newMerchant();
  const { data: locations } = await api.locations.get();
  const main = locations?.[0]?.id;
  const far = await api.locations.post({ name: uniqueName("loc") });
  const shared = await api.inventories.post({
    name: uniqueName("stock"),
    dimension: "COUNT",
    quantity: 1,
  });
  if (!main || far.error || shared.error) {
    throw new Error(`openStocks: ${JSON.stringify(far.error ?? shared.error)}`);
  }
  const own = await newSingle(api, {
    prices: {},
    quantity: 6,
    locationId: main,
    status: "DRAFT",
  });
  const moved = await api
    .inventories({ id: own.inventoryId })
    .transfers.post({ from: main, to: far.data.id, quantity: 2 });
  if (moved.error) {
    throw new Error(`openStocks: ${JSON.stringify(moved.error.value)}`);
  }
  const baseline = await driftBaseline();
  const ids = { s: own.inventoryId, t: shared.data.id };
  return { api, baseline, ids, locations: [main, far.data.id], ...own };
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

const stock = host<App, Act, Reply, Snap>({
  open: openStocks,
  async act(app, a) {
    const { error, status } = await call(app, a);
    return { op: a.op, status, code: codeOf(error) };
  },
  async observe(app) {
    const keys = ["all", ...app.locations];
    const [s, t, product, lists] = await Promise.all([
      readStock(app.api, app.ids.s),
      readStock(app.api, app.ids.t),
      app.api.products({ id: app.productId }).get({ query: { locale: "fr" } }),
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

const call = (app: App, a: Act) => {
  const one = app.api.inventories({
    id: app.ids[a.op === "perUnit" ? "s" : a.stock],
  });
  if (a.op === "adjust") {
    return one.patch({ adjust: a.delta, locationId: a.at });
  }
  if (a.op === "count") {
    return one.patch({ count: a.count, locationId: a.at });
  }
  if (a.op === "transfer") {
    return one.transfers.post({ from: a.from, to: a.to, quantity: 1 });
  }
  if (a.op === "low") {
    return one.patch({ lowStockAt: a.lowStockAt });
  }
  const link = { inventoryId: app.ids.s, quantityPerUnit: a.quantityPerUnit };
  return app.api
    .products({ id: app.productId })
    .patch(
      { variants: { update: [{ id: app.variantId, stock: [link] }] } },
      { headers: { "x-version": a.version } },
    );
};

const choices = (w: World<State, Hosts>): Choice<Act>[] => {
  const s = w.snapshots.stock;
  const [main = "", far = ""] = w.apps.stock.locations;
  const perUnit =
    PER_UNIT[(PER_UNIT.indexOf(s.stocks.s.minPerUnit) + 1) % PER_UNIT.length] ??
    1;
  return [
    ...STOCKS.flatMap((name) =>
      s.stocks[name].levels.flatMap(({ locationId: at, onHand, quantity }) => [
        choice<Act>({ op: "adjust", stock: name, at, delta: 1 }),
        ...(onHand > 0
          ? [choice<Act>({ op: "adjust", stock: name, at, delta: -1 }, 2)]
          : []),
        choice<Act>({
          op: "count",
          stock: name,
          at,
          count: quantity === 3 ? 2 : 3,
        }),
        ...(quantity > 0
          ? [
              choice<Act>(
                {
                  op: "transfer",
                  stock: name,
                  from: at,
                  to: at === main ? far : main,
                },
                quantity === 1 ? 6 : 2,
              ),
            ]
          : []),
      ]),
    ),
    ...STOCKS.map((name) =>
      choice<Act>({
        op: "low",
        stock: name,
        lowStockAt: s.stocks[name].lowStockAt === 2 ? 4 : 2,
      }),
    ),
    choice<Act>(
      { op: "perUnit", quantityPerUnit: perUnit, version: s.version },
      2,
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

const checkLists = (s: DeepReadonly<Snap>) => {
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
      } else if (row) {
        expect(row.quantity, "location-row-is-level").toEqual(
          level?.quantity ?? 0,
        );
        checkState(where, row.quantity, row.state, one);
      }
    }
  }
};

export default test<Act, State, Hosts>({
  id: "inventory-levels-add-up",
  description:
    "A stock is the sum of its levels; every list, sort and counter shows the same state, out below what one sale takes.",
  maxSteps: 10,
  concurrency: 2,
  cover: {
    "adjust-race": 10,
    "transfer-race": 5,
    "per-unit-vs-stock-move": 10,
  },
  hosts: { stock },
  state: () => ({ round: { step: 0, before: null, sent: [], replies: [] } }),
  choices,
  act(w, a) {
    if (w.state.round.step !== w.step) {
      w.state.round = {
        step: w.step,
        before: w.snapshots.stock,
        sent: [],
        replies: [],
      };
    }
    w.state.round.sent.push(a);
    w.hosts.stock.send(a);
  },
  reply(w, _sent, raw) {
    const r = raw as Reply;
    w.state.round.replies.push(r);
    const short = r.status === 409 && r.code === "INSUFFICIENT_STOCK";
    const allowed = {
      adjust: r.status === 200 || short,
      count: r.status === 200,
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
    checkLists(s);
    const { before, sent, replies } = w.state.round;
    if (!before || w.state.round.step !== w.step) {
      return;
    }
    const ops = sent.map(({ op }) => op);
    if (
      ops.includes("perUnit") &&
      ops.some((op) => op !== "perUnit" && op !== "low")
    ) {
      w.collect("per-unit-vs-stock-move");
    }
    const [first, second] = sent;
    if (
      !(first && second) ||
      first.op === "perUnit" ||
      second.op === "perUnit" ||
      first.stock !== second.stock
    ) {
      return;
    }
    if (
      first.op === "adjust" &&
      second.op === "adjust" &&
      first.at === second.at
    ) {
      w.collect("adjust-race");
      const lost = replies.filter(({ status }) => status !== 200).length;
      const delta = first.delta + second.delta + lost;
      const onHand = (snap: DeepReadonly<Snap>) =>
        snap.stocks[first.stock].levels.find(
          ({ locationId }) => locationId === first.at,
        )?.onHand ?? 0;
      assert(
        onHand(s) === onHand(before) + delta,
        "adjusts-both-count",
        JSON.stringify({ sent, replies }),
      );
    }
    const source = before.stocks[first.stock].levels.find(
      ({ locationId }) => first.op === "transfer" && locationId === first.from,
    );
    if (
      first.op === "transfer" &&
      second.op === "transfer" &&
      first.from === second.from &&
      source?.quantity === 1
    ) {
      w.collect("transfer-race");
      assertOneWinner(
        replies,
        { status: 409, code: "INSUFFICIENT_STOCK" },
        "last-unit-transfer-one-winner",
      );
    }
  },
});
