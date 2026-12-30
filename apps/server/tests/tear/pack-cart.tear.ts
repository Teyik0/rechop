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
  isOverlapped,
  onePerCustomer,
  OVERLAPPED,
  readDrifts,
} from "./invariants";
import type { Round } from "./rounds";
import { newRound, roundOf, startRound } from "./rounds";

const { delivery } = await import("../utils/helper");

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
type CartLine = Seen & {
  issue: string | null;
  totalPrice: number;
  surcharges: number[];
};

interface Snap {
  bLeft: number;
  carts: { total: number; lines: CartLine[] }[];
  drifts: Record<string, string>;
  orders: (Placed & { status: OrderModel.OrderStatus })[][];
  prices: number[];
  slot: string;
  surcharges: number[];
  version: number;
}
type Recorded = Reply &
  Pick<Act, "op" | "shop"> & { need: number; to: number[] | null };
interface State {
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

const placedOf = (
  app: App,
  order: Omit<OrderModel.shopperOrder, "withdrawable" | "withdrawnAt">,
): Placed => ({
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
    const { basket, cart } = app.shoppers[a.shop];
    const held = basket.items.find(
      (line) =>
        (line.selections?.find(({ optionId }) => optionId === app.optionB)
          ?.quantity ?? 0) === a.b,
    );
    if (held) {
      held.quantity += 1;
    } else {
      basket.items.push({
        variantId: app.pack.variantId,
        quantity: 1,
        selections,
      });
    }
    const { error, status } = await cart.quote.post(basket, query);
    return { status, code: codeOf(error), placed: null };
  }
  if (a.op === "checkout") {
    const { data, error, status } = await app.shoppers[a.shop].checkout.post(
      { delivery, expected: { total: a.total, currency: "EUR" } },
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
    ...app.shoppers.map(({ basket, cart }) =>
      basket.items.length
        ? cart.quote.post(basket, query)
        : { data: { lines: [], totalAmount: 0 }, error: null },
    ),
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
        const { issue, quantity, unitPrice, totalPrice } = line;
        const surcharges = [a?.surcharge ?? 0, b?.surcharge ?? 0];
        const seen = { issue, quantity, unitPrice, totalPrice, surcharges };
        return { ...seen, b: b?.quantity ?? 0 };
      });
      return { total: data.totalAmount, lines };
    }),
    orders: orders.map(({ data, error }) => {
      assert(data, "read-orders", JSON.stringify(error?.value));
      return data
        .map((order) => ({ ...placedOf(app, order), status: order.status }))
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

const state = (): State => ({ round: newRound() });
const needOf = (lines: readonly Seen[]) =>
  lines.reduce((sum, { b, quantity }) => sum + b * quantity, 0);

const shopping = (
  s: Snap,
  picks: number[],
  [add, pay]: number[],
): Choice<Act>[] => [
  ...SHOPS.flatMap((shop) => {
    const { total, lines } = s.carts[shop] ?? { total: 0, lines: [] };
    const seen = lines.map(
      ({ issue, totalPrice, surcharges, ...line }) => line,
    );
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
  w.state.round.replies.push({ op: a.op, shop: a.shop, need, to, ...r });
  const lost = (...codes: string[]) =>
    status === 409 && codes.includes(code ?? "");
  const shopId = w.apps.packs.shops[a.shop].id;
  const total = a.op === "checkout" ? a.total : null;
  const seen = placed?.total === total && placed?.storeId === shopId;
  const allowed = {
    add: status === 200,
    surcharge: status === 200 || lost("VERSION_CONFLICT"),
    checkout:
      (status === 201 && seen) || lost(...short, "PRICE_CHANGED", OVERLAPPED),
  };
  assert(allowed[a.op], `${a.op}-outcome`, JSON.stringify({ a, r }));
  if (a.op === "checkout" && placed) {
    const seenLines = a.lines.map((line) => ({ ...line, balanced: true }));
    seenLines.sort((x, y) => x.b - y.b || x.quantity - y.quantity);
    expect(placed.lines, "order-lines-as-seen").toEqual(seenLines);
  }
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
    const listed = s.orders[shop] ?? [];
    const known = new Set(before?.orders[shop]?.map(({ id }) => id));
    const open = listed.filter(({ status }) => status === "PENDING");
    expect(open.length, "last-order-replaces").toEqual(listed.length && 1);
    const own = of("checkout").filter((r) => r.shop === shop);
    const placed = own.flatMap((r) => (r.placed ? [r.placed.id] : []));
    const ids = listed.map(({ id }) => id).filter((id) => !known.has(id));
    expect(ids, "orders-in-their-store").toEqual(placed);
    assert(placed[0] || !own.some(isOverlapped), "overlapped-by-a-placed-one");
    if (!of("add").length) {
      onePerCustomer(own);
    }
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

const heldBy = (s: DeepReadonly<Snap>, shop: Shop) =>
  needOf(
    (s.orders[shop] ?? []).flatMap(({ lines, status }) =>
      status === "PENDING" ? lines : [],
    ),
  );
const contended = (s: DeepReadonly<Snap>) => {
  const [one = 0, two = 0] = SHOPS.map(
    (shop) => needOf(s.carts[shop]?.lines ?? []) - heldBy(s, shop),
  );
  return Math.max(one, two) <= s.bLeft && one + two > s.bLeft;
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
    const lost = onePerCustomer(alone, ({ shop }) => shop).find((r) => r.code);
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
  description:
    "Two stores' customers compete for the last units of a pick: the quote shows who is short, the checkout refuses them.",
  maxSteps: 12,
  concurrency: 3,
  cover: { "last-picks-race": 5, "choice-unavailable": 10 },
  hosts: { packs: packHost(B_STOCK) },
  state,
  choices: ({ snapshots: { packs: s } }) =>
    shopping(s, [1, 2], [1, contended(s) ? 20 : s.orders.flat().length && 1]),
  act,
  reply(w, sent, raw) {
    record(w, sent.action, raw as Reply, SHORT);
  },
  check(w) {
    const { before, of, replies } = checkCarts(w);
    const isShort = (r: Outcome) => SHORT.includes(r.code ?? "");
    const s = w.snapshots.packs;
    const units = s.bLeft + heldBy(s, 0) + heldBy(s, 1);
    expect(units, "pick-held-by-orders").toEqual(B_STOCK);
    const [x, y] = replies;
    if (before && x && !y) {
      const left = before.bLeft + heldBy(before, x.shop);
      if (x.op === "add") {
        const lines = s.carts[x.shop]?.lines ?? [];
        const short = lines.map(({ issue }) => issue !== null);
        expect(short, "quote-sees-stock").toEqual(shortLines(lines, left));
      } else {
        const met =
          x.need > left ? x.status === 409 && isShort(x) : x.code === null;
        assert(met, "quiet-checkout-sees-stock", `${x.need}`);
      }
    }
    const checkouts = of("checkout");
    const both = new Set(checkouts.map(({ shop }) => shop)).size === 2;
    if (before && both && contended(before) && !of("add").length) {
      w.collect("last-picks-race");
      const won = checkouts.filter(({ status }) => status === 201);
      const shops = [...new Set(won.map(({ shop }) => shop))];
      expect(shops.length, "last-picks-one-winner").toEqual(1);
      const lost = checkouts.filter((r) => !shops.includes(r.shop));
      assert(lost.every(isShort), "last-picks-loser-short");
    }
    if (replies.some(isShort)) {
      w.collect("choice-unavailable");
    }
  },
});
