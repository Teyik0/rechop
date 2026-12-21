import type {
  CheckWorld,
  Choice,
  DeepReadonly,
  World,
} from "@anomaly/tear/mbt";
import { assert, choice, expect, host, test } from "@anomaly/tear/mbt";
import type * as ProductModel from "@rechop/server/modules/products/model";

import { newMerchant, newShopper, query } from "./clients";
import { newPack, newShop, newSingle, uniqueName } from "./fixtures";
import type { Outcome } from "./invariants";
import {
  assertNoDrift,
  assertOneWinner,
  codeOf,
  driftBaseline,
  readDrifts,
} from "./invariants";

const { sentSlots, shippingAddress } = await import("../utils/helper");

const STOCK = { a: 1, b: 2, box: 2 };
const PRICE = 2000;
const ITEMS = ["a", "b", "box"] as const;
type Item = (typeof ITEMS)[number];
type Pack = "duo" | "solo";
type Act =
  | { op: "sale"; buyer: 0 | 1; pack: Pack }
  | { op: "cancel"; orderId: string }
  | { op: "assemble"; quantity: number }
  | { op: "takeApart"; quantity: number }
  | { op: "slot"; slots: ProductModel.slotWrite[]; version: number }
  | { op: "adjust"; item: Item; delta: 1 | -1 }
  | { op: "reprice"; amount: number; version: number };
interface Reply extends Outcome {
  op: Act["op"];
  pack: Pack | null;
  unitPrice: number | null;
}
interface Snap {
  drifts: Record<string, string>;
  items: Record<Item, { quantity: number; reserved: number }>;
  packs: Record<Pack, Awaited<ReturnType<typeof readPack>>>;
  pending: { id: string; email: string | null }[];
  perPack: Record<string, number>;
  recipe: { available: number; ready: number | null; readyOnHand: number };
}
interface State {
  round: { step: number; before: Snap | null; replies: Reply[] };
}
type Hosts = { shop: typeof shop };

const openPacks = async () => {
  const { api } = await newMerchant();
  const shop = await newShop(api);
  const box = await api.inventories.post({
    name: uniqueName("box"),
    dimension: "COUNT",
    quantity: STOCK.box,
  });
  if (box.error) {
    throw new Error(`openPacks box: ${JSON.stringify(box.error.value)}`);
  }
  const prices = { [shop.id]: 500 };
  const a = await newSingle(api, { prices, quantity: STOCK.a });
  const b = await newSingle(api, { prices, quantity: STOCK.b });
  const one = (option: { variantId: string } | { inventoryId: string }) => ({
    quantity: 1,
    options: [option],
  });
  const duo = [
    one({ variantId: b.variantId }),
    one({ inventoryId: box.data.id }),
  ];
  const pack = (slots: ReturnType<typeof one>[]) =>
    newPack(api, {
      prices: { [shop.id]: PRICE },
      slots: [one({ variantId: a.variantId }), ...slots],
    });
  const packs = { duo: await pack(duo), solo: await pack([]) };
  const buyers = [await newShopper(shop), await newShopper(shop)] as const;
  const stocks = { a: a.inventoryId, b: b.inventoryId, box: box.data.id };
  const baseline = await driftBaseline();
  return { api, baseline, buyers, packs, shop, stocks };
};
type App = Awaited<ReturnType<typeof openPacks>>;

const call = (app: App, a: Act) => {
  const duo = app.packs.duo;
  if (a.op === "sale") {
    const items = [{ variantId: app.packs[a.pack].variantId, quantity: 1 }];
    return app.buyers[a.buyer].order({ items, shippingAddress });
  }
  if (a.op === "cancel") {
    return app.api
      .orders({ id: a.orderId })
      .status.patch({ status: "CANCELLED" });
  }
  if (a.op === "assemble" || a.op === "takeApart") {
    const quantity = a.op === "assemble" ? a.quantity : -a.quantity;
    return app.api.inventories
      .assembly({ variantId: duo.variantId })
      .post({ quantity });
  }
  if (a.op === "adjust") {
    return app.api
      .inventories({ id: app.stocks[a.item] })
      .patch({ adjust: a.delta });
  }
  const edit =
    a.op === "slot"
      ? { id: duo.variantId, slots: a.slots }
      : {
          id: duo.variantId,
          prices: { update: [{ storeId: app.shop.id, amount: a.amount }] },
        };
  return app.api
    .products({ id: duo.productId })
    .patch(
      { variants: { update: [edit] } },
      { headers: { "x-version": a.version } },
    );
};

const readPack = async (app: App, pack: Pack) => {
  const [admin, shown] = await Promise.all([
    app.api.products({ id: app.packs[pack].productId }).get(query),
    app.api
      .stores({ storeId: app.shop.id })
      .products({ id: app.packs[pack].productId })
      .get(query),
  ]);
  const variant =
    admin.data?.kind === "BUNDLE" ? admin.data.variants[0] : undefined;
  assert(admin.data && variant && shown.data, "read-pack", pack);
  return {
    available: variant.available ?? -1,
    ready: variant.ready,
    out: shown.data.stockState === "out",
    price: variant.prices[app.shop.id] ?? -1,
    slots: sentSlots(variant),
    version: admin.data.version,
  };
};

const shop = host<App, Act, Reply, Snap>({
  open: openPacks,
  async act(app, a) {
    const { data, error, status } = await call(app, a);
    const order =
      data && typeof data === "object" && "order" in data ? data.order : null;
    return {
      op: a.op,
      status,
      code: codeOf(error),
      pack: a.op === "sale" ? a.pack : null,
      unitPrice: order?.items[0]?.unitPrice ?? null,
    };
  },
  async observe(app) {
    const [duo, solo, stocks, recipe, orders] = await Promise.all([
      readPack(app, "duo"),
      readPack(app, "solo"),
      app.api.inventories.get({ query: { take: 25 } }),
      app.api.inventories
        .assembly({ variantId: app.packs.duo.variantId })
        .get(),
      app.api.orders.get({ query: { storeId: app.shop.id, take: 100 } }),
    ]);
    assert(stocks.data && recipe.data && orders.data, "read-stocks-orders");
    const byId = new Map(stocks.data.map((one) => [one.id, one]));
    const held = (id: string | null) => {
      const one = id ? byId.get(id) : undefined;
      return { quantity: one?.quantity ?? 0, reserved: one?.reserved ?? 0 };
    };
    const { quantity, reserved } = held(recipe.data.readyStockId);
    return {
      packs: { duo, solo },
      items: {
        a: held(app.stocks.a),
        b: held(app.stocks.b),
        box: held(app.stocks.box),
      },
      recipe: {
        available: recipe.data.available,
        ready: recipe.data.ready,
        readyOnHand: quantity + reserved,
      },
      perPack: Object.fromEntries(
        recipe.data.stocks.map((one) => [one.inventoryId, one.perPack]),
      ),
      pending: orders.data
        .filter(({ status }) => status === "PENDING")
        .map(({ id, customer }) => ({ id, email: customer.email })),
      drifts: await readDrifts(app.baseline),
    };
  },
});

const sales = (w: World<State, Hosts>, packs: Pack[]): Choice<Act>[] => {
  const { pending } = w.snapshots.shop;
  return [
    ...w.apps.shop.buyers.flatMap(({ email }, index) =>
      pending.some((order) => order.email === email)
        ? []
        : packs.map((pack) =>
            choice<Act>({ op: "sale", buyer: index === 0 ? 0 : 1, pack }, 2),
          ),
    ),
    ...pending.map(({ id }) => choice<Act>({ op: "cancel", orderId: id })),
  ];
};

const CONFLICT = { status: 409, code: "VERSION_CONFLICT" };
const SHORT = { status: 409, code: "INSUFFICIENT_STOCK" };
const CODES: Record<Act["op"], readonly string[]> = {
  sale: [SHORT.code, "PRICE_CHANGED"],
  cancel: ["INVALID_STATUS_TRANSITION"],
  assemble: ["ASSEMBLY_SHORT"],
  takeApart: ["READY_SHORT"],
  slot: [CONFLICT.code],
  adjust: [SHORT.code],
  reprice: [CONFLICT.code],
};

const base = {
  maxSteps: 10,
  concurrency: 2,
  hosts: { shop },
  state: (): State => ({ round: { step: 0, before: null, replies: [] } }),
  act(w: World<State, Hosts>, a: Act) {
    if (w.state.round.step !== w.step) {
      w.state.round = { step: w.step, before: w.snapshots.shop, replies: [] };
    }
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
  for (const { out, available } of Object.values(s.packs)) {
    expect(out, "pack-out-when-none-left").toEqual(available === 0);
  }
  const { before, replies, step } = w.state.round;
  const round = before && step === w.step ? { before, replies } : null;
  const ops = round?.replies.map(({ op }) => op) ?? [];
  const sold = round?.replies.filter(({ op }) => op === "sale") ?? [];
  const changed = sold.some(({ code }) => code === "PRICE_CHANGED");
  assert(!changed || ops.includes("reprice"), "price-changed-on-reprice");
  for (const op of new Set(ops)) {
    const twice = ops.filter((one) => one === op).length === 2;
    if (twice && (op === "slot" || op === "reprice")) {
      const edits = round?.replies.filter((r) => r.op === op) ?? [];
      assertOneWinner(edits, CONFLICT, `${op}-one-winner`);
    }
    if (op !== "sale" && ops.includes("sale")) {
      w.collect(`${op}-vs-sale`);
    }
  }
  const pack = sold[0]?.pack;
  if (
    round &&
    pack &&
    sold.every((r) => r.pack === pack) &&
    sold.length === ops.length
  ) {
    const left = round.before.packs[pack].available;
    expect(
      sold.filter(({ status }) => status === 201).length,
      "pack-sells-what-it-shows",
    ).toEqual(Math.min(sold.length, left));
    if (sold.length === 2 && left === 1) {
      w.collect("last-pack-race");
      assertOneWinner(sold, SHORT, "last-pack-one-winner");
    }
  }
  return round;
};

export default test<Act, State, Hosts>({
  ...base,
  id: "bundles-assembly-conserves",
  description: "Assembling, taking apart and selling packs keeps every item.",
  cover: {
    "assemble-vs-sale": 10,
    "takeApart-vs-sale": 10,
    "last-pack-race": 10,
  },
  choices: (w) => [
    ...sales(w, ["duo"]),
    ...[1, 2].flatMap((quantity) => [
      choice<Act>({ op: "assemble", quantity }),
      choice<Act>({ op: "takeApart", quantity }),
    ]),
  ],
  check(w) {
    checkRound(w);
    const { items, packs, perPack, recipe } = w.snapshots.shop;
    for (const item of ITEMS) {
      const per = perPack[w.apps.shop.stocks[item]] ?? 0;
      const { quantity, reserved } = items[item];
      expect(
        quantity + reserved + per * recipe.readyOnHand,
        "items-conserved",
      ).toEqual(STOCK[item]);
    }
    expect(
      { ready: packs.duo.ready, available: packs.duo.available },
      "pack-is-ready-plus-makeable",
    ).toEqual({
      ready: recipe.ready,
      available: (recipe.ready ?? 0) + recipe.available,
    });
  },
});

export const recipe = test<Act, State, Hosts>({
  ...base,
  id: "bundles-recipe-edit",
  description: "A pack never promises more than its items hold.",
  cover: { "slot-vs-sale": 10, "adjust-vs-sale": 10 },
  choices(w) {
    const { items, packs } = w.snapshots.shop;
    const { slots, version } = packs.duo;
    const [first, ...rest] = slots;
    const resized = first
      ? [{ ...first, quantity: first.quantity === 1 ? 2 : 1 }, ...rest]
      : [];
    return [
      ...sales(w, ["duo"]),
      choice<Act>({ op: "slot", slots: resized, version }, 3),
      ...ITEMS.flatMap((item) => [
        choice<Act>({ op: "adjust", item, delta: 1 }),
        ...(items[item].quantity > 0
          ? [choice<Act>({ op: "adjust", item, delta: -1 })]
          : []),
      ]),
    ];
  },
  check(w) {
    checkRound(w);
    const { items, packs } = w.snapshots.shop;
    const takes = packs.duo.slots.map(({ quantity }) => quantity);
    for (const [index, item] of ITEMS.entries()) {
      const per = takes[index] ?? 1;
      assert(
        packs.duo.available * per <= items[item].quantity,
        "pack-promises-no-more-than-items",
        JSON.stringify({ item, per, packs, items }),
      );
    }
  },
});

export const shared = test<Act, State, Hosts>({
  ...base,
  id: "bundles-shared-items",
  description: "Two packs share an item's last unit, at a shown price.",
  cover: { "shared-last-unit": 5, "reprice-vs-sale": 10 },
  choices(w) {
    const { price, version } = w.snapshots.shop.packs.duo;
    const amount = price === PRICE ? PRICE + 300 : PRICE;
    const reprice = choice<Act>({ op: "reprice", amount, version });
    return [...sales(w, ["duo", "solo"]), reprice];
  },
  check(w) {
    const round = checkRound(w);
    const { packs } = w.snapshots.shop;
    assert(
      packs.duo.available <= packs.solo.available,
      "duo-needs-what-solo-needs",
      JSON.stringify(packs),
    );
    const sold = round?.replies.filter(({ op }) => op === "sale") ?? [];
    const both = new Set(sold.map(({ pack }) => pack)).size === 2;
    if (both && round?.before.items.a.quantity === 1) {
      w.collect("shared-last-unit");
      assertOneWinner(sold, SHORT, "shared-last-unit-one-winner");
    }
    const shown = [round?.before.packs.duo.price, packs.duo.price];
    for (const { pack, unitPrice } of sold) {
      const seen = pack === "duo" ? shown : [PRICE];
      assert(
        unitPrice === null || seen.includes(unitPrice),
        "sale-charges-a-shown-price",
        JSON.stringify({ seen, sold }),
      );
    }
  },
});
