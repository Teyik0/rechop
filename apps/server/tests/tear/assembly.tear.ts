import type { CheckWorld, DeepReadonly, World } from "@anomaly/tear/mbt";
import { assert, choice, expect, host, test } from "@anomaly/tear/mbt";
import type * as ProductModel from "@rechop/server/modules/products/model";

import { newMerchant, newShopper, query } from "./clients";
import {
  failed,
  fillCart,
  newPack,
  newShop,
  newSingle,
  uniqueName,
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

const { sentSlots, shippingAddress } = await import("../utils/helper");

const STOCK = { spice: 3, box: 2 };
const ITEMS = ["spice", "box"] as const;
const LATER = [0, 6, 15];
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
type Act = { after?: number } & (
  | { op: "sale"; buyer: number; short: boolean }
  | { op: "cancel"; orderId: string; short: false }
  | { op: "assemble" | "takeApart"; quantity: number; short: boolean }
  | {
      op: "slot";
      slots: ProductModel.slotWrite[];
      version: number;
      short: boolean;
    }
);
type Reply = Act & Outcome & { raced: boolean };
interface Snap {
  available: number;
  drifts: Record<string, string>;
  items: Record<string, { quantity: number; reserved: number }>;
  orders: { id: string; email: string | null; status: string }[];
  perPack: Record<string, number>;
  ready: { left: number; onHand: number };
  slots: ProductModel.slotWrite[];
  toAssemble: number;
  version: number;
}
interface State {
  round: Round<Reply, Snap>;
}
type Hosts = { shop: typeof shop };

const openPack = async () => {
  const { api } = await newMerchant();
  const shop = await newShop(api);
  const box = await api.inventories.post({
    name: uniqueName("box"),
    dimension: "COUNT",
    quantity: STOCK.box,
  });
  if (box.error) {
    throw failed("openPack box", box.error);
  }
  const { inventoryId: spice, variantId } = await newSingle(api, {
    prices: { [shop.id]: 500 },
    quantity: STOCK.spice,
  });
  const pack = await newPack(api, {
    prices: { [shop.id]: 2000 },
    slots: [{ variantId }, { inventoryId: box.data.id }].map((option) => ({
      quantity: 1,
      options: [option],
    })),
  });
  const assembled = await api.inventories
    .assembly({ variantId: pack.variantId })
    .post({ quantity: 1 });
  if (assembled.error) {
    throw failed("openPack assembly", assembled.error);
  }
  const buyers = await Promise.all([1, 2, 3, 4].map(() => newShopper(shop)));
  const items = [{ variantId: pack.variantId, quantity: 1 }];
  await Promise.all(buyers.map((buyer) => fillCart(buyer, items)));
  const stocks = { spice, box: box.data.id };
  const baseline = await driftBaseline();
  return { api, baseline, buyers, pack, shop, stocks, watched: watch() };
};
type App = Awaited<ReturnType<typeof openPack>>;

const call = (app: App, a: Act) => {
  const { productId, variantId } = app.pack;
  if (a.op === "sale") {
    const buyer = app.buyers[a.buyer];
    assert(buyer, "buyer-known", String(a.buyer));
    return buyer.checkout.post({ shippingAddress }, query);
  }
  if (a.op === "cancel") {
    return app.api
      .orders({ id: a.orderId })
      .status.patch({ status: "CANCELLED" });
  }
  if (a.op === "slot") {
    return app.api
      .products({ id: productId })
      .patch(
        { variants: { update: [{ id: variantId, slots: a.slots }] } },
        { headers: { "x-version": a.version } },
      );
  }
  const quantity = a.op === "assemble" ? a.quantity : -a.quantity;
  return app.api.inventories.assembly({ variantId }).post({ quantity });
};

const shop = host<App, Act, Reply, Snap>({
  open: openPack,
  async act(app, a) {
    const { done, raced } = await app.watched(
      async () => await call(app, a),
      a.after,
    );
    return { ...a, status: done.status, code: codeOf(done.error), raced };
  },
  async observe(app) {
    const { productId, variantId } = app.pack;
    const [admin, stocks, recipe, orders] = await Promise.all([
      app.api.products({ id: productId }).get(query),
      app.api.inventories.get({ query: { take: 25 } }),
      app.api.inventories.assembly({ variantId }).get(),
      app.api.orders.get({ query: { storeId: app.shop.id, take: 100 } }),
    ]);
    const variant =
      admin.data?.kind === "BUNDLE" ? admin.data.variants[0] : undefined;
    assert(admin.data && variant, "read-pack", JSON.stringify(admin.error));
    assert(stocks.data && recipe.data && orders.data, "read-stocks-orders");
    const held = (id: string | null) => {
      const one = stocks.data.find((stock) => stock.id === id);
      return { quantity: one?.quantity ?? 0, reserved: one?.reserved ?? 0 };
    };
    const ready = held(recipe.data.readyStockId);
    expect(
      { ready: variant.ready, available: variant.available },
      "pack-is-ready-plus-makeable",
    ).toEqual({
      ready: recipe.data.ready,
      available: ready.quantity + recipe.data.available,
    });
    return {
      available: variant.available ?? 0,
      slots: sentSlots(variant),
      version: admin.data.version,
      items: { spice: held(app.stocks.spice), box: held(app.stocks.box) },
      ready: { left: ready.quantity, onHand: ready.quantity + ready.reserved },
      toAssemble: recipe.data.available,
      perPack: Object.fromEntries(
        recipe.data.stocks.map((one) => [one.inventoryId, one.perPack]),
      ),
      orders: orders.data.map(({ id, status, customer }) => ({
        id,
        status,
        email: customer.email,
      })),
      drifts: await readDrifts(app.baseline),
    };
  },
});

const CONFLICT = { status: 409, code: "VERSION_CONFLICT" };
const SHORT = { status: 409, code: "INSUFFICIENT_STOCK" };
const READY_LEFT = "PACK_READY_LEFT";
const CODES: Record<Act["op"], readonly string[]> = {
  sale: [SHORT.code],
  cancel: ["INVALID_STATUS_TRANSITION"],
  assemble: ["ASSEMBLY_SHORT"],
  takeApart: ["READY_SHORT"],
  slot: [CONFLICT.code, READY_LEFT],
};

const base = {
  maxSteps: 12,
  concurrency: 2,
  hosts: { shop },
  state: (): State => ({ round: newRound() }),
  act(w: World<State, Hosts>, a: Act) {
    startRound(w, w.snapshots.shop);
    w.hosts.shop.send(a);
  },
  reply(w: World<State, Hosts>, _sent: unknown, raw: unknown) {
    const r = raw as Reply;
    w.state.round.replies.push(r);
    const refused = r.status === 409 && CODES[r.op].includes(r.code ?? "");
    const done = r.status === 200 || r.status === 201;
    assert(done || refused, `${r.op}-outcome`, JSON.stringify(r));
  },
};

const checkRound = (w: CheckWorld<DeepReadonly<State>, Hosts>) => {
  const s = w.snapshots.shop;
  assertNoDrift(s.drifts);
  for (const item of ITEMS) {
    const { quantity = 0, reserved = 0 } = s.items[item] ?? {};
    const inPacks = (s.perPack[w.apps.shop.stocks[item]] ?? 0) * s.ready.onHand;
    expect(quantity + reserved + inPacks, "items-conserved").toEqual(
      STOCK[item],
    );
  }
  const round = roundOf(w);
  const { before, of, replies } = round;
  if (!before) {
    return round;
  }
  const done = replies.filter(({ code }) => code === null);
  for (const r of replies) {
    assert(
      done.includes(r) ? !r.short || replies.length > 1 : r.short || replies[1],
      "refused-when-short-or-raced",
      JSON.stringify(replies),
    );
  }
  const made = done.reduce((sum, r) => {
    const quantity = "quantity" in r ? r.quantity : 0;
    return sum + (r.op === "takeApart" ? -quantity : quantity);
  }, 0);
  expect(s.ready.onHand, "ready-moves-as-sent").toEqual(
    before.ready.onHand + made,
  );
  const [slots] = done.flatMap((r) => (r.op === "slot" ? [r.slots] : []));
  expect(JSON.stringify(s.slots), "slots-as-sent").toEqual(
    JSON.stringify(slots ?? before.slots),
  );
  const edits = of("slot");
  if (edits.length === 2 && !edits[0]?.short) {
    assertOneWinner(edits, CONFLICT, "slot-one-winner");
  }
  assert(
    edits.length === 2 || edits.every(({ code }) => code !== CONFLICT.code),
    "slot-stale-only-after-a-slot",
    JSON.stringify(replies),
  );
  return round;
};

const assembling = (s: Snap, quantities: number[], likely: number) =>
  LATER.flatMap((after) =>
    quantities.flatMap((quantity) => {
      const [made, apart] = [quantity > s.toAssemble, quantity > s.ready.left];
      return [
        choice<Act>(
          { op: "assemble", quantity, short: made, after },
          made || s.ready.onHand > 0 ? 1 : likely,
        ),
        choice<Act>(
          { op: "takeApart", quantity, short: apart, after },
          apart ? 1 : 2 * likely,
        ),
      ];
    }),
  );

export default test<Act, State, Hosts>({
  ...base,
  id: "assembly-conserves-items",
  description: "Assembling, taking apart and selling packs keeps every item.",
  cover: {
    "assemble-vs-sale": 10,
    "takeApart-vs-sale": 10,
    "last-pack-race": 10,
  },
  choices(w) {
    const s = w.snapshots.shop;
    const pending = s.orders.filter(({ status }) => status === "PENDING");
    return [
      ...w.apps.shop.buyers.flatMap(({ email }, buyer) =>
        pending.some((order) => order.email === email)
          ? []
          : [choice<Act>({ op: "sale", buyer, short: s.available === 0 }, 6)],
      ),
      ...pending.map(({ id }) =>
        choice<Act>({ op: "cancel", orderId: id, short: false }, 5),
      ),
      ...assembling(s, [1, 2], 3),
    ];
  },
  check(w) {
    const { before, of, replies } = checkRound(w);
    const sold = of("sale");
    if (sold.length && sold.length === replies.length) {
      const left = before?.available ?? 0;
      expect(
        sold.filter(({ status }) => status === 201).length,
        "pack-sells-what-it-shows",
      ).toEqual(Math.min(sold.length, left));
      if (sold.length === 2 && left === 1) {
        w.collect("last-pack-race");
        assertOneWinner(sold, SHORT, "last-pack-one-winner");
      }
    }
    const [rival] = of("assemble", "takeApart");
    if (rival && sold.length && replies.every((r) => r.raced && !r.short)) {
      w.collect(`${rival.op}-vs-sale`);
    }
  },
});

export const recipe = test<Act, State, Hosts>({
  ...base,
  id: "assembly-recipe-edit",
  description: "No ready-made pack outlives the recipe it was assembled from.",
  cover: { "assemble-vs-slot": 20, "takeApart-vs-slot": 20 },
  choices(w) {
    const s = w.snapshots.shop;
    const [first, ...rest] = s.slots;
    const slots = first
      ? [{ ...first, quantity: first.quantity === 1 ? 2 : 1 }, ...rest]
      : [];
    const short = s.ready.onHand > 0;
    return [
      ...assembling(s, [1], 3),
      choice<Act>({ op: "slot", slots, version: s.version, short }, 8),
    ];
  },
  check(w) {
    const { before, of } = checkRound(w);
    const [rival] = of("assemble", "takeApart");
    if (!rival?.raced || rival.short || !of("slot").length) {
      return;
    }
    if (before?.ready.onHand === (rival.op === "takeApart" ? 1 : 0)) {
      w.collect(`${rival.op}-vs-slot`);
    }
  },
});
