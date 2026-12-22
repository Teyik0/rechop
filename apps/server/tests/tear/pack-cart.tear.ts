import type {
  CheckWorld,
  Choice,
  DeepReadonly,
  World,
} from "@anomaly/tear/mbt";
import { assert, choice, expect, host, test } from "@anomaly/tear/mbt";
import type * as OrderModel from "@rechop/server/modules/orders/model";

import { newShopper, query, spiceWorldMerchant } from "./clients";
import { inStores, newPack, newShop, newSingle } from "./fixtures";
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

const { shippingAddress } = await import("../utils/helper");

const SHOPS = [0, 1] as const;
type Shop = (typeof SHOPS)[number];
const SURCHARGES = [150, 80] as const;
const SLOT = 2;
const B_STOCK = 5;
const STALE = { status: 409, code: "VERSION_CONFLICT" };
const SHORT = ["CHOICE_UNAVAILABLE", "INSUFFICIENT_STOCK"];

type Seen = { b: number; quantity: number; unitPrice: number };
type Line = Seen & { balanced: boolean };
type Placed = { id: string; storeId: string; total: number; lines: Line[] };
type Act =
  | { op: "add"; shop: Shop; b: number }
  | { op: "surcharge"; shop: Shop; to: number[]; slot: string; version: number }
  | { op: "checkout"; shop: Shop; total: number; lines: Seen[] };
type Reply = Outcome & { placed: Placed | null };
type CartLine = Seen & { totalPrice: number; surcharges: number[] };

interface Snap {
  bLeft: number;
  carts: { total: number; lines: CartLine[] }[];
  drifts: Record<string, string>;
  orders: { id: string; status: OrderModel.shopperOrder["status"] }[][];
  prices: number[];
  slot: string;
  surcharges: number[];
  version: number;
}
type Recorded = Outcome &
  Pick<Act, "op" | "shop"> & { need: number; to: number[] | null };
interface State {
  placed: Record<string, Placed>;
  round: Round<Recorded, Snap>;
}

const openPacks = async (bStock: number) => {
  const { api } = await spiceWorldMerchant();
  const shops = [await newShop(api), await newShop(api)] as const;
  const priced = (amounts: readonly number[]) =>
    Object.fromEntries(shops.map(({ id }, i) => [id, amounts[i] ?? 0]));
  const [a, b] = await Promise.all([
    newSingle(api, { prices: priced([400, 450]), quantity: 500 }),
    newSingle(api, { prices: priced([700, 750]), quantity: bStock }),
  ]);
  const slot = (surcharges: readonly number[]) => ({
    quantity: SLOT,
    options: [
      { variantId: a.variantId },
      { variantId: b.variantId, surcharges: inStores(priced(surcharges)) },
    ],
  });
  const pack = await newPack(api, {
    prices: priced([1500, 1700]),
    slots: [slot(SURCHARGES)],
  });
  const [optionA = "", optionB = ""] = pack.optionIds[0] ?? [];
  const [one, two] = shops;
  const shoppers = [await newShopper(one), await newShopper(two)] as const;
  const baseline = await driftBaseline();
  return { api, b, pack, optionA, optionB, slot, shops, shoppers, baseline };
};
type App = Awaited<ReturnType<typeof openPacks>>;

const placedOf = (app: App, order: OrderModel.shopperOrder): Placed => ({
  id: order.id,
  storeId: order.storeId,
  total: order.totalAmount,
  lines: order.items
    .map(({ quantity, unitPrice, totalPrice, children }) => {
      const b = children.find(({ variantId }) => variantId === app.b.variantId);
      const allocated = children.reduce((n, c) => n + c.allocatedAmount, 0);
      const balanced =
        allocated === totalPrice && totalPrice === unitPrice * quantity;
      const picked = (b?.quantity ?? 0) / quantity;
      return { b: picked, quantity, unitPrice, balanced };
    })
    .toSorted((x, y) => x.b - y.b || x.quantity - y.quantity),
});

const actOn = async (app: App, a: Act): Promise<Reply> => {
  if (a.op === "add") {
    const selections = [
      { optionId: app.optionA, quantity: SLOT - a.b },
      { optionId: app.optionB, quantity: a.b },
    ].filter(({ quantity }) => quantity > 0);
    const item = { variantId: app.pack.variantId, quantity: 1, selections };
    const { cart } = app.shoppers[a.shop];
    const add = { items: { add: [item] } };
    const { error, status } = await cart.patch(add, query);
    return { status, code: codeOf(error), placed: null };
  }
  if (a.op === "checkout") {
    const { data, error, status } = await app.shoppers[a.shop].checkout.post(
      { shippingAddress, expected: { total: a.total, currency: "EUR" } },
      query,
    );
    const placed = data ? placedOf(app, data.order) : null;
    return { status, code: codeOf(error), placed };
  }
  const slots = [{ id: a.slot, ...app.slot(a.to) }];
  const variants = { update: [{ id: app.pack.variantId, slots }] };
  const { error, status } = await app.api
    .products({ id: app.pack.productId })
    .patch({ variants }, { headers: { "x-version": a.version } });
  return { status, code: codeOf(error), placed: null };
};

const observeOn = async (app: App): Promise<Snap> => {
  const { orders: list } = app.api;
  const [pack, stock, orders, ...carts] = await Promise.all([
    app.api.products({ id: app.pack.productId }).get(query),
    app.api.inventories({ id: app.b.inventoryId }).get(),
    Promise.all(
      app.shops.map(({ id: storeId }) => list.get({ query: { storeId } })),
    ),
    ...app.shoppers.map(({ cart }) => cart.get(query)),
  ]);
  const variant = pack.data?.kind === "BUNDLE" ? pack.data.variants[0] : null;
  const slot = variant?.slots[0];
  const optionB = slot?.options.find(({ id }) => id === app.optionB);
  assert(pack.data && slot && optionB, "read-pack", JSON.stringify(pack));
  assert(stock.data, "read-stock", JSON.stringify(stock.error?.value));
  return {
    version: pack.data.version,
    slot: slot.id,
    prices: app.shops.map(({ id }) => variant.prices[id] ?? 0),
    surcharges: app.shops.map(({ id }) => optionB.surcharges[id] ?? 0),
    bLeft: stock.data.quantity,
    carts: carts.map(({ data, error }) => {
      assert(data, "read-cart", JSON.stringify(error?.value));
      const lines = data.lines.map(({ selections, ...line }) => {
        const [a, b] = [app.optionA, app.optionB].map((id) =>
          selections.find(({ optionId }) => optionId === id),
        );
        const { quantity, unitPrice, totalPrice } = line;
        const surcharges = [a?.surcharge ?? 0, b?.surcharge ?? 0];
        const seen = { quantity, unitPrice, totalPrice, surcharges };
        return { ...seen, b: b?.quantity ?? 0 };
      });
      return { total: data.totalAmount, lines };
    }),
    orders: orders.map(({ data, error }) => {
      assert(data, "read-orders", JSON.stringify(error?.value));
      return data
        .map(({ id, status }) => ({ id, status }))
        .toSorted((x, y) => x.id.localeCompare(y.id));
    }),
    drifts: await readDrifts(app.baseline),
  };
};

const packHost = (bStock: number) => {
  const open = () => openPacks(bStock);
  return host<App, Act, Reply, Snap>({ open, act: actOn, observe: observeOn });
};
type Hosts = { packs: ReturnType<typeof packHost> };

const state = (): State => ({ round: newRound(), placed: {} });
const needOf = (lines: readonly Seen[]) =>
  lines.reduce((sum, { b, quantity }) => sum + b * quantity, 0);

const shopping = (
  s: Snap,
  picks: number[],
  [add, pay]: number[],
): Choice<Act>[] => [
  ...SHOPS.flatMap((shop) => {
    const { total, lines } = s.carts[shop] ?? { total: 0, lines: [] };
    const seen = lines.map(({ totalPrice, surcharges, ...line }) => line);
    const checkout = { op: "checkout" as const, shop, total, lines: seen };
    return lines.length && pay ? [choice<Act>(checkout, pay)] : [];
  }),
  ...SHOPS.flatMap((shop) =>
    picks.map((b) => choice<Act>({ op: "add", shop, b }, add)),
  ),
];

const act = (w: World<State, Hosts>, a: Act) => {
  startRound(w, w.snapshots.packs);
  w.hosts.packs.send(a);
};

const record = (w: World<State, Hosts>, a: Act, r: Reply, short: string[]) => {
  const { status, code, placed } = r;
  const need = a.op === "add" ? a.b : a.op === "checkout" ? needOf(a.lines) : 0;
  const to = a.op === "surcharge" ? a.to : null;
  const { op, shop } = a;
  w.state.round.replies.push({ op, shop, need, to, status, code });
  const lost = (...codes: string[]) =>
    status === 409 && codes.includes(code ?? "");
  const shopId = w.apps.packs.shops[a.shop].id;
  const total = a.op === "checkout" ? a.total : null;
  const seen = placed?.total === total && placed?.storeId === shopId;
  const allowed = {
    add: status === 200 || lost(...short),
    surcharge: status === 200 || lost("VERSION_CONFLICT"),
    checkout: (status === 201 && seen) || lost(...short, "PRICE_CHANGED"),
  };
  assert(allowed[a.op], `${a.op}-outcome`, JSON.stringify({ a, r }));
  if (a.op !== "checkout" || !placed) {
    return;
  }
  w.state.placed[placed.id] = placed;
  expect(placed.lines, "order-lines-as-seen").toEqual(
    a.lines
      .map((line) => ({ ...line, balanced: true }))
      .toSorted((x, y) => x.b - y.b || x.quantity - y.quantity),
  );
};

type Need = Pick<Seen, "b" | "quantity">;
const shortLines = (lines: readonly Need[], left: number) => {
  let rest = left;
  return lines.map(({ b, quantity }) => {
    const short = b * quantity > rest;
    rest -= short ? 0 : b * quantity;
    return short;
  });
};

const addShorts = (cart: readonly Need[], b: number, left: number) => {
  const at = cart.findIndex((line) => line.b === b);
  const raised = { b, quantity: (cart[at]?.quantity ?? 0) + 1 };
  const was = shortLines(cart, left);
  const after = at < 0 ? [...cart, raised] : cart.with(at, raised);
  const now = shortLines(after, left);
  if (now.at(at)) {
    return "own";
  }
  return now.some((short, i) => short && !was[i]) ? "older" : null;
};

type Cart = DeepReadonly<Snap["carts"][number]> | undefined;
const heldOf = (cart: Cart, b: number) =>
  cart?.lines.find((line) => line.b === b)?.quantity ?? 0;

const checkCarts = (w: CheckWorld<DeepReadonly<State>, Hosts>) => {
  const s = w.snapshots.packs;
  assertNoDrift(s.drifts);
  const { before, of } = roundOf(w);
  for (const shop of SHOPS) {
    const lines = s.carts[shop]?.lines ?? [];
    const surcharge = s.surcharges[shop] ?? 0;
    for (const { b, surcharges, unitPrice, totalPrice, quantity } of lines) {
      const unit = (s.prices[shop] ?? 0) + b * surcharge;
      expect({ surcharges, unitPrice, totalPrice }, "line-price").toEqual({
        surcharges: [0, b ? surcharge : 0],
        unitPrice: unit,
        totalPrice: unit * quantity,
      });
    }
    const picked = lines.map(({ b }) => b).toSorted();
    expect(picked, "one-line-per-pick").toEqual([...new Set(picked)]);
    const placed = Object.values(w.state.placed).filter(
      ({ storeId }) => storeId === w.apps.packs.shops[shop].id,
    );
    const listed = s.orders[shop] ?? [];
    const ids = listed.map(({ id }) => id);
    const placedIds = placed.map(({ id }) => id).toSorted();
    expect(ids, "orders-in-their-store").toEqual(placedIds);
    const open = listed.some(({ status }) => status === "PENDING");
    assert(open || !ids.length, "replaced-only-by-another-order", `${ids}`);
    for (const b of before ? [0, 1, 2] : []) {
      const adds = of("add").filter((r) => r.shop === shop);
      const same = adds.filter((r) => r.need === b);
      if (same.length === 2) {
        w.collect("same-pick-race");
      }
      const added = same.filter(({ status }) => status === 200).length;
      expect(heldOf(s.carts[shop], b), "adds-add-up").toEqual(
        heldOf(before?.carts[shop], b) + added,
      );
    }
  }
  return roundOf(w);
};

export default test<Act, State, Hosts>({
  id: "pack-cart-prices",
  description: "Each store's surcharges, from cart line to order line.",
  maxSteps: 12,
  concurrency: 2,
  cover: { "same-pick-race": 5, "checkout-vs-edit": 10, "price-changed": 5 },
  hosts: { packs: packHost(500) },
  state,
  choices: ({ snapshots: { packs: s } }) => [
    ...SHOPS.map((shop) => {
      const base = SURCHARGES[shop];
      const next = s.surcharges[shop] === base ? base + 7 : base;
      const to = s.surcharges.with(shop, next);
      const edit = { shop, to, slot: s.slot, version: s.version };
      const weight = heldOf(s.carts[shop], 1) ? 7 : 1;
      return choice<Act>({ op: "surcharge", ...edit }, weight);
    }),
    ...shopping(s, [0, 1], [3, 5]),
  ],
  act,
  reply(w, sent, raw) {
    record(w, sent.action, raw as Reply, []);
  },
  check(w) {
    const { before, of, replies } = checkCarts(w);
    const [edits, checkouts] = [of("surcharge"), of("checkout")];
    const sent = edits.find(({ status }) => status === 200)?.to;
    const stored = [...(sent ?? before?.surcharges ?? SURCHARGES)];
    expect(w.snapshots.packs.surcharges, "surcharge-stored").toEqual(stored);
    const alone = checkouts.length === replies.length ? checkouts : [];
    const lost = alone.find(({ status }) => status !== 201);
    assert(!lost, "quiet-checkout-places", JSON.stringify(lost));
    if (edits.length === 2) {
      assertOneWinner(edits, STALE, "edit-one-winner");
    }
    if (edits.length && checkouts.length) {
      w.collect("checkout-vs-edit");
    }
    if (checkouts.some(({ code }) => code === "PRICE_CHANGED")) {
      w.collect("price-changed");
    }
  },
});

export const lastPicks = test<Act, State, Hosts>({
  id: "pack-cart-last-picks",
  description: "Two stores' carts compete for the last units of a pick.",
  maxSteps: 12,
  concurrency: 3,
  cover: { "last-picks-race": 5, "choice-unavailable": 10 },
  hosts: { packs: packHost(B_STOCK) },
  state,
  choices: ({ snapshots: { packs: s } }) => {
    const need = needOf(s.carts.flatMap(({ lines }) => lines));
    const pressed = s.carts.every((c) => needOf(c.lines)) && need > s.bLeft;
    return shopping(s, [1, 2], [1, pressed ? 20 : 0]);
  },
  act,
  reply(w, sent, raw) {
    record(w, sent.action, raw as Reply, SHORT);
  },
  check(w) {
    const { before, of, replies } = checkCarts(w);
    const s = w.snapshots.packs;
    const pending = s.orders.flat().filter((o) => o.status === "PENDING");
    const taken = pending.flatMap(({ id }) => w.state.placed[id]?.lines ?? []);
    expect(s.bLeft, "pick-held-by-orders").toEqual(B_STOCK - needOf(taken));
    const left = before?.bLeft ?? 0;
    const fresh = (shop: Shop) => before?.orders[shop]?.length === 0;
    const [x, y] = replies;
    if (x && !y && fresh(x.shop)) {
      const cart = before?.carts[x.shop]?.lines ?? [];
      const shorted = x.op === "add" ? addShorts(cart, x.need, left) : null;
      const short = x.op === "add" ? shorted !== null : x.need > left;
      const won = x.status === 200 || x.status === 201;
      const lost = x.status === 409 && SHORT.includes(x.code ?? "");
      assert(short ? lost : won, "quiet-call-sees-stock", `${x.need}`);
      if (shorted === "older") {
        w.collect("add-would-short-older-line");
      }
    }
    const checkouts = of("checkout");
    const [one = 0, two = 0] = SHOPS.map((shop) =>
      fresh(shop) ? checkouts.find((r) => r.shop === shop)?.need : 0,
    );
    if (one && two && Math.max(one, two) <= left && one + two > left) {
      w.collect("last-picks-race");
      const won = checkouts.filter(({ status }) => status === 201);
      const shops = [...new Set(won.map(({ shop }) => shop))];
      expect(shops.length, "last-picks-one-winner").toEqual(1);
      const lost = checkouts.filter((r) => !shops.includes(r.shop));
      const short = lost.every(({ code }) => SHORT.includes(code ?? ""));
      assert(short, "last-picks-loser-short", JSON.stringify(lost));
    }
    if (replies.some(({ code }) => SHORT.includes(code ?? ""))) {
      w.collect("choice-unavailable");
    }
  },
});
