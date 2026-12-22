import type {
  CheckWorld,
  Choice,
  DeepReadonly,
  World,
} from "@anomaly/tear/mbt";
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
  onePerCustomer,
  OVERLAPPED,
  readDrifts,
} from "./invariants";
import type { Round } from "./rounds";
import { newRound, roundOf, startRound } from "./rounds";

const { sentSlots, shippingAddress } = await import("../utils/helper");

const STOCK = { a: 1, b: 2, box: 2 };
const PRICE = 2000;
const ITEMS = ["a", "b", "box"] as const;
type Item = (typeof ITEMS)[number];
type Pack = "duo" | "solo";
type Act =
  | { op: "sale"; buyer: number; pack: Pack; short: boolean }
  | { op: "cancel"; orderId: string }
  | { op: "slot"; slots: ProductModel.slotWrite[]; version: number }
  | { op: "adjust"; item: Item; delta: 1 | -1 }
  | { op: "reprice"; amount: number; version: number };
type Reply = Act & Outcome & { unitPrice: number | null };
interface Snap {
  drifts: Record<string, string>;
  items: Record<Item, { quantity: number; reserved: number }>;
  packs: Record<Pack, Awaited<ReturnType<typeof readPack>>>;
  pending: { id: string; email: string | null }[];
}
interface State {
  round: Round<Reply, Snap>;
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
    throw failed("openPacks box", box.error);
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
  const wanted: Pack[] = ["duo", "duo", "duo", "solo"];
  const buyers = await Promise.all(
    wanted.map(async (wants) => {
      const shopper = await newShopper(shop);
      const { variantId } = packs[wants];
      await fillCart(shopper, [{ variantId, quantity: 1 }]);
      return { ...shopper, pack: wants };
    }),
  );
  const stocks = { a: a.inventoryId, b: b.inventoryId, box: box.data.id };
  const baseline = await driftBaseline();
  return { api, baseline, buyers, packs, shop, stocks };
};
type App = Awaited<ReturnType<typeof openPacks>>;

const call = (app: App, a: Act) => {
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
  if (a.op === "adjust") {
    return app.api
      .inventories({ id: app.stocks[a.item] })
      .patch({ adjust: a.delta });
  }
  const { productId, variantId: id } = app.packs.duo;
  const edit =
    a.op === "slot"
      ? { id, slots: a.slots }
      : {
          id,
          prices: { update: [{ storeId: app.shop.id, amount: a.amount }] },
        };
  return app.api
    .products({ id: productId })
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
    const unitPrice = order?.items[0]?.unitPrice ?? null;
    return { ...a, status, code: codeOf(error), unitPrice };
  },
  async observe(app) {
    const [duo, solo, stocks, orders] = await Promise.all([
      readPack(app, "duo"),
      readPack(app, "solo"),
      app.api.inventories.get({ query: { take: 25 } }),
      app.api.orders.get({ query: { storeId: app.shop.id, take: 100 } }),
    ]);
    assert(stocks.data && orders.data, "read-stocks-orders");
    const held = (item: Item) => {
      const one = stocks.data.find(({ id }) => id === app.stocks[item]);
      assert(one, "stock-listed", item);
      return { quantity: one.quantity, reserved: one.reserved };
    };
    return {
      packs: { duo, solo },
      items: { a: held("a"), b: held("b"), box: held("box") },
      pending: orders.data
        .filter(({ status }) => status === "PENDING")
        .map(({ id, customer }) => ({ id, email: customer.email })),
      drifts: await readDrifts(app.baseline),
    };
  },
});

const sales = (w: World<State, Hosts>, packs: Pack[]): Choice<Act>[] => {
  const { pending, packs: shown } = w.snapshots.shop;
  return [
    ...w.apps.shop.buyers.flatMap(({ email, pack }, buyer) =>
      !packs.includes(pack) || pending.some((order) => order.email === email)
        ? []
        : [
            choice<Act>(
              { op: "sale", buyer, pack, short: shown[pack].available === 0 },
              4,
            ),
          ],
    ),
    ...pending.map(({ id }) => choice<Act>({ op: "cancel", orderId: id }, 5)),
  ];
};

const CONFLICT = { status: 409, code: "VERSION_CONFLICT" };
const SHORT = { status: 409, code: "INSUFFICIENT_STOCK" };
const CODES: Record<Act["op"], readonly string[]> = {
  sale: [SHORT.code, "PRICE_CHANGED", OVERLAPPED],
  cancel: ["INVALID_STATUS_TRANSITION"],
  slot: [CONFLICT.code],
  adjust: [SHORT.code],
  reprice: [CONFLICT.code],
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
  const { drifts, items, packs } = w.snapshots.shop;
  assertNoDrift(drifts);
  for (const { out, available } of Object.values(packs)) {
    expect(out, "pack-out-when-none-left").toEqual(available === 0);
  }
  const { before, of, replies } = roundOf(w);
  const sent = replies.flatMap((r) => (r.op === "sale" ? [r] : []));
  const sold = onePerCustomer(sent, ({ buyer }) => buyer);
  if (!before) {
    return { before, sold };
  }
  const changed = sold.some(({ code }) => code === "PRICE_CHANGED");
  assert(!changed || of("reprice").length, "price-changed-on-reprice");
  for (const op of ["slot", "reprice"] as const) {
    if (of(op).length === 2) {
      assertOneWinner(of(op), CONFLICT, `${op}-one-winner`);
    }
  }
  const done = replies.filter(({ code }) => code === null);
  const [slots] = done.flatMap((r) => (r.op === "slot" ? [r.slots] : []));
  const [amount] = done.flatMap((r) => (r.op === "reprice" ? [r.amount] : []));
  expect(JSON.stringify(packs.duo.slots), "slots-as-sent").toEqual(
    JSON.stringify(slots ?? before.packs.duo.slots),
  );
  expect(packs.duo.price, "price-as-sent").toEqual(
    amount ?? before.packs.duo.price,
  );
  const onHand = (held: DeepReadonly<Snap["items"][Item]>) =>
    held.quantity + held.reserved;
  for (const item of ITEMS) {
    const moved = done.reduce(
      (sum, r) => sum + (r.op === "adjust" && r.item === item ? r.delta : 0),
      0,
    );
    expect(onHand(items[item]), "items-move-as-adjusted").toEqual(
      onHand(before.items[item]) + moved,
    );
  }
  if (sold.some(({ short }) => !short)) {
    for (const { op } of replies.filter((r) => r.op !== "sale")) {
      w.collect(`${op}-vs-sale`);
    }
  }
  const pack = sold[0]?.pack;
  if (
    pack &&
    sent.length === replies.length &&
    sold.every((r) => r.pack === pack)
  ) {
    const left = before.packs[pack].available;
    expect(
      sold.filter(({ status }) => status === 201).length,
      "pack-sells-what-it-shows",
    ).toEqual(Math.min(sold.length, left));
    if (sold.length === 2 && left === 1) {
      w.collect("last-pack-race");
      assertOneWinner(sold, SHORT, "last-pack-one-winner");
    }
  }
  return { before, sold };
};

export default test<Act, State, Hosts>({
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
      choice<Act>({ op: "slot", slots: resized, version }, 8),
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
  cover: { "shared-last-unit": 5, "reprice-vs-sale": 10, "last-pack-race": 10 },
  choices(w) {
    const { price, version } = w.snapshots.shop.packs.duo;
    const amount = price === PRICE ? PRICE + 300 : PRICE;
    const reprice = choice<Act>({ op: "reprice", amount, version }, 4);
    return [...sales(w, ["duo", "solo"]), reprice];
  },
  check(w) {
    const { before, sold } = checkRound(w);
    const { packs } = w.snapshots.shop;
    assert(
      packs.duo.available <= packs.solo.available,
      "duo-needs-what-solo-needs",
      JSON.stringify(packs),
    );
    const both = new Set(sold.map(({ pack }) => pack)).size === 2;
    if (both && before?.items.a.quantity === 1) {
      w.collect("shared-last-unit");
      assertOneWinner(sold, SHORT, "shared-last-unit-one-winner");
    }
    const shown = [before?.packs.duo.price, packs.duo.price];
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
