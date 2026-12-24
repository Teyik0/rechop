import type { Choice, DeepReadonly, World } from "@anomaly/tear/mbt";
import { assert, choice, expect, host, test } from "@anomaly/tear/mbt";
import type * as OrderModel from "@rechop/server/modules/orders/model";

import { newMerchant, newShopper, query } from "./clients";
import {
  fillCart,
  homeOf,
  newLocation,
  newShop,
  newSingle,
  sendStock,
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
import { CANCEL_LOST, payWebhook } from "./orders";
import type { Round } from "./rounds";
import { newRound, roundOf, startRound } from "./rounds";

const { shippingAddress } = await import("../utils/helper");

const STOCK = 7;

type Order = Pick<
  OrderModel.orderResult,
  "id" | "stripeSessionId" | "totalAmount" | "status"
> & {
  email: string | null;
  parcels: { locationId: string; status: string; quantity: number }[];
};
type Act =
  | { op: "buy"; buyer: number }
  | { op: "pay"; order: Order }
  | { op: "cancel"; orderId: string }
  | { op: "sell"; locations: string[]; version: number }
  | { op: "transfer"; from: string; to: string };
type Reply = Act & Outcome;

interface Snap {
  drifts: Record<string, string>;
  levels: {
    locationId: string;
    onHand: number;
    reserved: number;
    quantity: number;
  }[];
  orders: Order[];
  sells: boolean;
  store: { locations: string[]; version: number };
}
interface State {
  round: Round<Reply, Snap>;
}
type Hosts = { shop: typeof shop };

const openShop = async () => {
  const { api } = await newMerchant();
  const main = await homeOf(api);
  const [a, b, c] = [
    await newLocation(api),
    await newLocation(api),
    await newLocation(api),
  ];
  const shop = await newShop(api, { locations: [a, b] });
  const item = await newSingle(api, {
    prices: { [shop.id]: 1000 },
    quantity: STOCK,
    locationId: main,
  });
  const send = (to: string, quantity: number) =>
    sendStock(api, item.inventoryId, { from: main, to, quantity });
  await Promise.all([send(a, 2), send(b, 1), send(c, 1)]);
  const buyers = await Promise.all([1, 2, 3, 4, 5].map(() => newShopper(shop)));
  const items = [{ variantId: item.variantId, quantity: 1 }];
  await Promise.all(buyers.map((buyer) => fillCart(buyer, items)));
  const baseline = await driftBaseline();
  const locations = { main, a, b, c };
  return { api, baseline, buyers, item, locations, shop };
};
type App = Awaited<ReturnType<typeof openShop>>;

const call = async (app: App, a: Act) => {
  if (a.op === "pay") {
    return { status: await payWebhook(a.order), error: null };
  }
  if (a.op === "buy") {
    const buyer = app.buyers[a.buyer];
    assert(buyer, "buyer-known", String(a.buyer));
    return await buyer.checkout.post({ shippingAddress }, query);
  }
  if (a.op === "cancel") {
    return await app.api
      .orders({ id: a.orderId })
      .status.patch({ status: "CANCELLED" });
  }
  if (a.op === "sell") {
    return await app.api
      .stores({ storeId: app.shop.id })
      .patch(
        { locations: a.locations },
        { headers: { "x-version": a.version } },
      );
  }
  return await app.api
    .inventories({ id: app.item.inventoryId })
    .transfers.post({ from: a.from, to: a.to, quantity: 1 });
};

const shop = host<App, Act, Reply, Snap>({
  open: openShop,
  async act(app, a) {
    const { error, status } = await call(app, a);
    return { ...a, status, code: codeOf(error) };
  },
  async observe(app) {
    const [levels, store, orders, product] = await Promise.all([
      app.api.inventories({ id: app.item.inventoryId }).levels.get(),
      app.api.stores({ storeId: app.shop.id }).get(),
      app.api.orders.get({ query: { storeId: app.shop.id, take: 100 } }),
      app.api
        .stores({ storeId: app.shop.id })
        .products({ id: app.item.productId })
        .get(query),
    ]);
    assert(levels.data, "read-levels", JSON.stringify(levels.error?.value));
    assert(store.data, "read-store", JSON.stringify(store.error?.value));
    assert(orders.data, "read-orders", JSON.stringify(orders.error?.value));
    assert(
      product.data,
      "read-shop-product",
      JSON.stringify(product.error?.value),
    );
    return {
      levels: levels.data.map(({ locationId, onHand, reserved, quantity }) => ({
        locationId,
        onHand,
        reserved,
        quantity,
      })),
      store: {
        locations: [...store.data.locations],
        version: store.data.version,
      },
      orders: orders.data.map(
        ({
          id,
          stripeSessionId,
          totalAmount,
          status,
          customer,
          fulfillments,
        }) => ({
          id,
          email: customer.email,
          stripeSessionId,
          totalAmount,
          status,
          parcels: fulfillments.map((parcel) => ({
            locationId: parcel.location.id,
            status: parcel.status,
            quantity: parcel.items.reduce(
              (sum, item) => sum + (item.quantity ?? 0),
              0,
            ),
          })),
        }),
      ),
      sells: product.data.stockState !== "out",
      drifts: await readDrifts(app.baseline),
    };
  },
});

const freeIn = (s: DeepReadonly<Snap>) =>
  s.levels
    .filter(({ locationId }) => s.store.locations.includes(locationId))
    .reduce((sum, { quantity }) => sum + quantity, 0);

const RIVALS: Record<string, string> = {
  sell: "checkout-vs-locations-edit",
  transfer: "checkout-vs-transfer",
};
const LISTS = (l: App["locations"]) => [
  [l.a, l.b],
  [l.b, l.a],
  [l.b],
  [l.main, l.b],
  [l.c],
];

const choices = (w: World<State, Hosts>): Choice<Act>[] => {
  const s = w.snapshots.shop;
  const { locations } = w.apps.shop;
  const ring = [locations.main, locations.a, locations.b, locations.c];
  const current = s.store.locations.join();
  return [
    ...w.apps.shop.buyers.flatMap(({ email }, index) =>
      s.orders.some((o) => o.email === email && o.status !== "CANCELLED")
        ? []
        : [choice<Act>({ op: "buy", buyer: index }, 4)],
    ),
    ...s.orders.flatMap((order) =>
      order.status === "PENDING"
        ? [
            choice<Act>({ op: "pay", order }),
            choice<Act>({ op: "cancel", orderId: order.id }, 3),
          ]
        : [],
    ),
    ...LISTS(locations)
      .filter((list) => list.join() !== current)
      .map((list) =>
        choice<Act>(
          { op: "sell", locations: list, version: s.store.version },
          3,
        ),
      ),
    ...s.levels.flatMap(({ locationId, quantity }) => {
      const to = ring[(ring.indexOf(locationId) + 1) % ring.length];
      return quantity > 0 && to
        ? [choice<Act>({ op: "transfer", from: locationId, to }, 2)]
        : [];
    }),
  ];
};

export default test<Act, State, Hosts>({
  id: "stores-sell-their-locations",
  description:
    "Each location reserves what its open parcels hold; checkout takes only from the store's locations, whatever moves at once.",
  maxSteps: 12,
  concurrency: 2,
  cover: {
    "checkout-vs-locations-edit": 20,
    "checkout-vs-transfer": 10,
    "last-unit-race": 5,
  },
  hosts: { shop },
  state: () => ({ round: newRound() }),
  choices,
  act(w, a) {
    startRound(w, w.snapshots.shop);
    w.hosts.shop.send(a);
  },
  reply(w, _sent, raw) {
    const r = raw as Reply;
    w.state.round.replies.push(r);
    const refused = (status: number, ...codes: string[]) =>
      r.status === status && codes.includes(r.code ?? "");
    const allowed = {
      buy: r.status === 201 || refused(409, "INSUFFICIENT_STOCK", OVERLAPPED),
      pay: r.status === 200 || r.status === null,
      cancel: r.status === 200 || refused(409, ...CANCEL_LOST),
      sell: r.status === 200 || refused(409, "VERSION_CONFLICT"),
      transfer: r.status === 200 || refused(409, "INSUFFICIENT_STOCK"),
    }[r.op];
    assert(allowed, `${r.op}-outcome`, JSON.stringify(r));
  },
  check(w) {
    const s = w.snapshots.shop;
    assertNoDrift(s.drifts);
    for (const { locationId, reserved } of s.levels) {
      const held = s.orders
        .flatMap(({ parcels }) => parcels)
        .filter(
          (parcel) =>
            parcel.locationId === locationId && parcel.status === "PENDING",
        )
        .reduce((sum, { quantity }) => sum + quantity, 0);
      expect(reserved, "reserved-by-pending-parcels").toEqual(held);
    }
    expect(s.sells, "store-sells-its-locations").toEqual(freeIn(s) > 0);
    const { before, of, replies } = roundOf(w);
    if (!before) {
      return;
    }
    const edits = of("sell");
    const sales = of("buy");
    const buys = onePerCustomer(sales, (r) => r.op === "buy" && r.buyer);
    const sent = replies.filter(({ status }) => status === 200);
    for (const { locationId, onHand } of s.levels) {
      const was = before.levels.find((one) => one.locationId === locationId);
      const [came, left] = [
        sent.filter((r) => r.op === "transfer" && r.to === locationId),
        sent.filter((r) => r.op === "transfer" && r.from === locationId),
      ];
      expect(onHand, "on-hand-moves-as-sent").toEqual(
        (was?.onHand ?? 0) + came.length - left.length,
      );
    }
    const won = edits.find(({ status }) => status === 200);
    expect(s.store.locations, "store-sells-as-sent").toEqual([
      ...(won?.op === "sell" ? won.locations : before.store.locations),
    ]);
    const allowed = new Set([...before.store.locations, ...s.store.locations]);
    const known = new Set(before.orders.map(({ id }) => id));
    for (const order of s.orders.filter(({ id }) => !known.has(id))) {
      for (const { locationId } of order.parcels) {
        assert(
          allowed.has(locationId),
          "checkout-leaves-from-store-locations",
          JSON.stringify({ order, allowed: [...allowed] }),
        );
      }
    }
    const free = freeIn(before);
    if (buys.length && free > 0) {
      for (const { op } of replies.filter((r) => r.op in RIVALS)) {
        w.collect(RIVALS[op] ?? op);
      }
    }
    if (sales.length === replies.length) {
      expect(
        buys.filter(({ status }) => status === 201).length,
        "checkout-sells-what-locations-hold",
      ).toEqual(Math.min(buys.length, free));
      if (buys.length === 2 && free === 1) {
        w.collect("last-unit-race");
        assertOneWinner(
          buys,
          { status: 409, code: "INSUFFICIENT_STOCK" },
          "last-unit-one-winner",
        );
      }
    }
    if (edits.length === 2) {
      assertOneWinner(
        edits,
        { status: 409, code: "VERSION_CONFLICT" },
        "store-edit-one-winner",
      );
    }
  },
});
