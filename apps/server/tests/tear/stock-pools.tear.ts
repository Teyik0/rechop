import type { Choice, DeepReadonly, World } from "@anomaly/tear/mbt";
import { assert, choice, expect, host, test } from "@anomaly/tear/mbt";
import type * as OrderModel from "@rechop/server/modules/orders/model";

import { newMerchant, newShopper, query } from "./clients";
import { newShop, newSingle, uniqueName } from "./fixtures";
import type { Outcome } from "./invariants";
import {
  assertNoDrift,
  assertOneWinner,
  codeOf,
  driftBaseline,
  readDrifts,
} from "./invariants";
import { payWebhook } from "./orders";

const { shippingAddress } = await import("../utils/helper");

const STOCK = 4;
// A cancel loses to Stripe completing the session, to its webhook, or to another cancel.
const CANCEL_LOST: readonly string[] = [
  "ORDER_ALREADY_PAID",
  "ORDER_REQUIRES_REFUND",
  "INVALID_STATUS_TRANSITION",
];

type Order = Pick<
  OrderModel.orderResult,
  "id" | "stripeSessionId" | "totalAmount" | "status" | "userId"
> & { parcels: { locationId: string; status: string; quantity: number }[] };
type Act =
  | { op: "buy"; buyer: 0 | 1 }
  | { op: "pay"; order: Order }
  | { op: "cancel"; orderId: string }
  | { op: "pool"; locations: string[] }
  | { op: "move"; poolId: string; version: number }
  | { op: "transfer"; from: string; to: string };
interface Reply extends Outcome {
  op: Act["op"];
}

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
  round: { step: number; before: Snap | null; replies: Reply[] };
}
type Hosts = { shop: typeof shop };

const newLocation = async (
  api: Awaited<ReturnType<typeof newMerchant>>["api"],
) => {
  const { data, error } = await api.locations.post({ name: uniqueName("loc") });
  if (error) {
    throw new Error(
      `newLocation: ${error.status} ${JSON.stringify(error.value)}`,
    );
  }
  return data.id;
};

const openShop = async () => {
  const { api } = await newMerchant();
  const { data: start, error } = await api.locations.get();
  const main = start?.[0]?.id;
  if (!main) {
    throw new Error(`openShop locations: ${JSON.stringify(error?.value)}`);
  }
  const [a, b, c] = [
    await newLocation(api),
    await newLocation(api),
    await newLocation(api),
  ];
  const pool = async (locations: string[]) => {
    const made = await api.pools.post({ name: uniqueName("pool"), locations });
    if (made.error) {
      throw new Error(`openShop pool: ${JSON.stringify(made.error.value)}`);
    }
    return made.data.id;
  };
  const x = await pool([a, b]);
  const y = await pool([c]);
  const shop = await newShop(api, { stockPoolId: x });
  const item = await newSingle(api, {
    prices: { [shop.id]: 1000 },
    quantity: STOCK,
    locationId: main,
  });
  const moved = await api
    .inventories({ id: item.inventoryId })
    .transfers.post({ from: main, to: a, quantity: 1 });
  if (moved.error) {
    throw new Error(`openShop transfer: ${JSON.stringify(moved.error.value)}`);
  }
  const buyers = [await newShopper(shop), await newShopper(shop)] as const;
  const baseline = await driftBaseline();
  return {
    api,
    baseline,
    buyers,
    item,
    locations: { main, a, b, c },
    pools: { x, y },
    shop,
  };
};

const shop = host<Awaited<ReturnType<typeof openShop>>, Act, Reply, Snap>({
  open: openShop,
  async act(app, a) {
    if (a.op === "buy") {
      const items = [{ variantId: app.item.variantId, quantity: 1 }];
      const { error, status } = await app.buyers[a.buyer].order({
        items,
        shippingAddress,
      });
      return { op: a.op, status, code: codeOf(error) };
    }
    if (a.op === "pay") {
      return { op: a.op, status: await payWebhook(a.order), code: null };
    }
    if (a.op === "cancel") {
      const { error, status } = await app.api
        .orders({ id: a.orderId })
        .status.patch({ status: "CANCELLED" });
      return { op: a.op, status, code: codeOf(error) };
    }
    if (a.op === "pool") {
      const { error, status } = await app.api
        .pools({ stockPoolId: app.pools.x })
        .patch({ locations: a.locations });
      return { op: a.op, status, code: codeOf(error) };
    }
    if (a.op === "move") {
      const { error, status } = await app.api
        .stores({ storeId: app.shop.id })
        .patch(
          { stockPoolId: a.poolId },
          { headers: { "x-version": a.version } },
        );
      return { op: a.op, status, code: codeOf(error) };
    }
    const { error, status } = await app.api
      .inventories({ id: app.item.inventoryId })
      .transfers.post({ from: a.from, to: a.to, quantity: 1 });
    return { op: a.op, status, code: codeOf(error) };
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
          userId,
          fulfillments,
        }) => ({
          id,
          userId,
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

const POOL_LISTS = (l: { main: string; a: string; b: string }) => [
  [l.a, l.b],
  [l.b, l.a],
  [l.a],
  [l.main, l.b],
];

const choices = (w: World<State, Hosts>): Choice<Act>[] => {
  const s = w.snapshots.shop;
  const { locations, pools } = w.apps.shop;
  const ring = [locations.main, locations.a, locations.b, locations.c];
  const current = JSON.stringify(s.pools[pools.x]);
  return [
    ...w.apps.shop.buyers.flatMap(({ userId }, index) =>
      s.orders.some((o) => o.userId === userId && o.status === "PENDING")
        ? []
        : [choice<Act>({ op: "buy", buyer: index === 0 ? 0 : 1 }, 4)],
    ),
    ...s.orders.flatMap((order) =>
      order.status === "PENDING"
        ? [
            choice<Act>({ op: "pay", order }),
            choice<Act>({ op: "cancel", orderId: order.id }),
          ]
        : [],
    ),
    ...POOL_LISTS(locations)
      .filter((list) => JSON.stringify(list) !== current)
      .map((list) => choice<Act>({ op: "pool", locations: list })),
    choice<Act>({
      op: "move",
      poolId: s.store.poolId === pools.x ? pools.y : pools.x,
      version: s.store.version,
    }),
    ...s.levels.flatMap(({ locationId, quantity }) => {
      const to = ring[(ring.indexOf(locationId) + 1) % ring.length];
      return quantity > 0 && to
        ? [choice<Act>({ op: "transfer", from: locationId, to })]
        : [];
    }),
  ];
};

export default test<Act, State, Hosts>({
  id: "stock-pools-sell-the-pool",
  description:
    "Each location reserves what its open parcels hold; checkout takes only the store's pool, whatever moves at once.",
  maxSteps: 10,
  concurrency: 2,
  cover: {
    "checkout-vs-pool-edit": 10,
    "checkout-vs-store-move": 10,
    "checkout-vs-transfer": 10,
    "last-unit-race": 5,
  },
  hosts: { shop },
  state: () => ({ round: { step: 0, before: null, replies: [] } }),
  choices,
  act(w, a) {
    if (w.state.round.step !== w.step) {
      w.state.round = { step: w.step, before: w.snapshots.shop, replies: [] };
    }
    w.hosts.shop.send(a);
  },
  reply(w, _sent, raw) {
    const r = raw as Reply;
    w.state.round.replies.push(r);
    const refused = (status: number, ...codes: string[]) =>
      r.status === status && codes.includes(r.code ?? "");
    const allowed = {
      buy: r.status === 201 || refused(409, "INSUFFICIENT_STOCK"),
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
    expect(
      s.levels.reduce((sum, { onHand }) => sum + onHand, 0),
      "on-hand-kept",
    ).toEqual(STOCK);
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
    const { before, replies } = w.state.round;
    if (!before || w.state.round.step !== w.step) {
      return;
    }
    const ops = replies.map(({ op }) => op);
    const buys = replies.filter(({ op }) => op === "buy");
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
    if (buys.length && ops.includes("pool")) {
      w.collect("checkout-vs-pool-edit");
    }
    if (buys.length && ops.includes("move")) {
      w.collect("checkout-vs-store-move");
    }
    if (buys.length && ops.includes("transfer")) {
      w.collect("checkout-vs-transfer");
    }
    if (buys.length === replies.length) {
      const free = freeIn(before, before.store.poolId);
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
    const moves = replies.filter(({ op }) => op === "move");
    if (moves.length === 2) {
      assertOneWinner(
        moves,
        { status: 409, code: "VERSION_CONFLICT" },
        "store-move-one-winner",
      );
    }
  },
});
