import type { Choice, DeepReadonly, World } from "@anomaly/tear/mbt";
import { assert, choice, expect, host, test } from "@anomaly/tear/mbt";
import type * as OrderModel from "@rechop/server/modules/orders/model";

import { newMerchant, newShopper, query } from "./clients";
import {
  fillCart,
  homeOf,
  newLocation,
  newPool,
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
  | { op: "pool"; locations: string[] }
  | { op: "move"; poolId: string; version: number }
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
  pools: Record<string, string[]>;
  sells: boolean;
  store: { poolId: string; version: number };
}
interface State {
  round: Round<Reply, Snap>;
}
type Hosts = { shop: typeof shop };

const openShop = async () => {
  const { api } = await newMerchant();
  const { locationId: main } = await homeOf(api);
  const [a, b, c] = [
    await newLocation(api),
    await newLocation(api),
    await newLocation(api),
  ];
  const [x, y] = [await newPool(api, [a, b]), await newPool(api, [c])];
  const shop = await newShop(api, { stockPoolId: x });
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
  return { api, baseline, buyers, item, locations, pools: { x, y }, shop };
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
  if (a.op === "pool") {
    return await app.api
      .pools({ stockPoolId: app.pools.x })
      .patch({ locations: a.locations });
  }
  if (a.op === "move") {
    return await app.api
      .stores({ storeId: app.shop.id })
      .patch(
        { stockPoolId: a.poolId },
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
    const [levels, pools, store, orders, product] = await Promise.all([
      app.api.inventories({ id: app.item.inventoryId }).levels.get(),
      app.api.pools.get(),
      app.api.stores({ storeId: app.shop.id }).get(),
      app.api.orders.get({ query: { storeId: app.shop.id, take: 100 } }),
      app.api
        .stores({ storeId: app.shop.id })
        .products({ id: app.item.productId })
        .get(query),
    ]);
    assert(levels.data, "read-levels", JSON.stringify(levels.error?.value));
    assert(pools.data, "read-pools", JSON.stringify(pools.error?.value));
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
      pools: Object.fromEntries(
        pools.data.map(({ id, locations }) => [id, [...locations]]),
      ),
      store: { poolId: store.data.stockPoolId, version: store.data.version },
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

const freeIn = (s: DeepReadonly<Snap>, poolId: string) =>
  s.levels
    .filter(({ locationId }) => s.pools[poolId]?.includes(locationId))
    .reduce((sum, { quantity }) => sum + quantity, 0);

const RIVALS: Record<string, string> = {
  pool: "checkout-vs-pool-edit",
  move: "checkout-vs-store-move",
  transfer: "checkout-vs-transfer",
};
const POOL_LISTS = (l: { main: string; a: string; b: string }) => [
  [l.a, l.b],
  [l.b, l.a],
  [l.b],
  [l.main, l.b],
];

const choices = (w: World<State, Hosts>): Choice<Act>[] => {
  const s = w.snapshots.shop;
  const { locations, pools } = w.apps.shop;
  const ring = [locations.main, locations.a, locations.b, locations.c];
  const current = JSON.stringify(s.pools[pools.x]);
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
    ...POOL_LISTS(locations)
      .filter((list) => JSON.stringify(list) !== current)
      .map((list) => choice<Act>({ op: "pool", locations: list }, 2)),
    choice<Act>(
      {
        op: "move",
        poolId: s.store.poolId === pools.x ? pools.y : pools.x,
        version: s.store.version,
      },
      6,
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
  id: "stock-pools-sell-the-pool",
  description:
    "Each location reserves what its open parcels hold; checkout takes only the store's pool, whatever moves at once.",
  maxSteps: 12,
  concurrency: 2,
  cover: {
    "checkout-vs-pool-edit": 10,
    "checkout-vs-store-move": 10,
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
      pool: r.status === 200,
      move: r.status === 200 || refused(409, "VERSION_CONFLICT"),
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
    expect(s.sells, "store-sells-its-pool").toEqual(
      freeIn(s, s.store.poolId) > 0,
    );
    const { before, of, replies } = roundOf(w);
    if (!before) {
      return;
    }
    const [edits, moves] = [of("pool"), of("move")];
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
    const lists = edits.flatMap((r) => (r.op === "pool" ? [r.locations] : []));
    const { x } = w.apps.shop.pools;
    assert(
      (lists.length ? lists : [before.pools[x]]).some(
        (list) => list?.join() === s.pools[x]?.join(),
      ),
      "pool-holds-what-was-sent",
      JSON.stringify({ lists, pool: s.pools[x] }),
    );
    const won = moves.find(({ status }) => status === 200);
    expect(s.store.poolId, "store-moved-as-sent").toEqual(
      won?.op === "move" ? won.poolId : before.store.poolId,
    );
    const pools = [before.store.poolId, s.store.poolId];
    const allowed = new Set(
      pools.flatMap((id) => [
        ...(before.pools[id] ?? []),
        ...(s.pools[id] ?? []),
      ]),
    );
    const known = new Set(before.orders.map(({ id }) => id));
    for (const order of s.orders.filter(({ id }) => !known.has(id))) {
      for (const { locationId } of order.parcels) {
        assert(
          allowed.has(locationId),
          "checkout-leaves-from-pool",
          JSON.stringify({ order, allowed: [...allowed] }),
        );
      }
    }
    const free = freeIn(before, before.store.poolId);
    if (buys.length && free > 0) {
      for (const { op } of replies.filter((r) => r.op in RIVALS)) {
        w.collect(RIVALS[op] ?? op);
      }
    }
    if (sales.length === replies.length) {
      expect(
        buys.filter(({ status }) => status === 201).length,
        "checkout-sells-what-pool-holds",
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
    if (moves.length === 2) {
      assertOneWinner(
        moves,
        { status: 409, code: "VERSION_CONFLICT" },
        "store-move-one-winner",
      );
    }
  },
});
