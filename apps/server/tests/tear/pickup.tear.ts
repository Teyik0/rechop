import type { CheckWorld, Choice, DeepReadonly } from "@anomaly/tear/mbt";
import { assert, choice, expect, host, test } from "@anomaly/tear/mbt";
import type * as OrderModel from "@rechop/server/modules/orders/model";

import { hours, pickup, place } from "../utils/pickup-place";
import { newMerchant, newShopper } from "./clients";
import {
  failed,
  newLocation,
  newShop,
  newSingle,
  sendStock,
  uniqueName,
} from "./fixtures";
import type { Outcome } from "./invariants";
import { assertNoDrift, codeOf, driftBaseline, readDrifts } from "./invariants";
import type { SeenOrder } from "./orders";
import { payWebhook, seenOrder } from "./orders";
import type { Round } from "./rounds";
import { newRound, roundOf, startRound } from "./rounds";

const { delivery, LOCALE } = await import("../utils/helper");

type Act =
  | { op: "collect"; at: string; buyer: number }
  | { op: "ship"; buyer: number }
  | { op: "offer"; on: boolean; version: number }
  | { op: "pay"; order: SeenOrder }
  | {
      op: "advance";
      orderId: string;
      parcelId: string;
      step: "DELIVERED" | "PREPARED" | "SHIPPED";
    }
  | { op: "move"; orderId: string; parcelId: string; to: string };
type Reply = Act & Outcome & { placed: string | null };

const viewOf = (order: OrderModel.orderResult) => ({
  ...seenOrder(order),
  delivery: order.delivery.method,
  address: order.delivery.method === "HOME" && order.delivery.address !== null,
  at: order.delivery.method === "PICKUP" ? order.delivery.locationId : null,
  shipping: order.shippingAmount,
  parcels: order.fulfillments.map((parcel) => ({
    id: parcel.id,
    status: parcel.status,
    at: parcel.location.id,
    shipped: parcel.shippedAt !== null,
  })),
});
interface Snap {
  drifts: Record<string, string>;
  free: { at: string; quantity: number }[];
  offered: boolean;
  orders: ReturnType<typeof viewOf>[];
  version: number;
}
interface State {
  round: Round<Reply, Snap>;
}

const openPlace = async (
  api: Awaited<ReturnType<typeof newMerchant>>["api"],
) => {
  const id = await newLocation(api);
  const { error } = await api
    .locations({ locationId: id })
    .patch({ address: place, hours, pickup }, { headers: { "x-version": 1 } });
  if (error) {
    throw failed("openPlace", error);
  }
  return id;
};

const openShop = async () => {
  const { api } = await newMerchant();
  const [near, far] = [await openPlace(api), await openPlace(api)];
  const shop = await newShop(api, { locations: [near, far] });
  const item = await newSingle(api, {
    prices: { [shop.id]: 1000 },
    quantity: 3,
    locationId: near,
  });
  await sendStock(api, item.inventoryId, { from: near, to: far, quantity: 1 });
  const buyers = await Promise.all([1, 2, 3].map(() => newShopper(shop)));
  const baseline = await driftBaseline();
  return { api, baseline, buyers, far, item, near, shop };
};
type App = Awaited<ReturnType<typeof openShop>>;

const shopHost = host<App, Act, Reply, Snap>({
  open: openShop,
  async act(app, a) {
    if (a.op === "collect" || a.op === "ship") {
      const buyer = app.buyers[a.buyer];
      assert(buyer, "buyer-known", `${a.buyer}`);
      const items = [{ variantId: app.item.variantId, quantity: 1 }];
      const { data: cart } = await buyer.cart.quote.post(
        { items },
        { query: { locale: LOCALE } },
      );
      const at = cart?.pickupLocations
        .find(({ id }) => id === app.far)
        ?.times.at(-1);
      assert(at, "a-place-open-offers-times", app.far);
      const { data, error, status } = await buyer.order({
        items,
        delivery:
          a.op === "ship"
            ? delivery
            : { method: "PICKUP", locationId: a.at, at },
      });
      const placed = data && "order" in data ? data.order.id : null;
      return { ...a, status, code: codeOf(error), placed };
    }
    if (a.op === "pay") {
      return {
        ...a,
        status: (await payWebhook(a.order)) ?? 200,
        code: null,
        placed: null,
      };
    }
    if (a.op === "offer") {
      const { error, status } = await app.api
        .locations({ locationId: app.near })
        .patch(
          { name: uniqueName("loc"), pickup: a.on ? pickup : null },
          { headers: { "x-version": a.version } },
        );
      return { ...a, status, code: codeOf(error), placed: null };
    }
    const parcel = app.api
      .orders({ id: a.orderId })
      .fulfillments({ fulfillmentId: a.parcelId });
    const { error, status } =
      a.op === "move"
        ? await parcel.move.post({ locationId: a.to })
        : await parcel.patch(
            a.step === "SHIPPED"
              ? { status: a.step, trackingNumber: "TRK" }
              : { status: a.step },
          );
    return { ...a, status, code: codeOf(error), placed: null };
  },
  async observe(app) {
    const [orders, levels, places] = await Promise.all([
      app.api.orders.get({ query: { storeId: app.shop.id, take: 100 } }),
      app.api.inventories({ id: app.item.inventoryId }).levels.get(),
      app.api.locations.get(),
    ]);
    const near = places.data?.find(({ id }) => id === app.near);
    assert(orders.data && levels.data && near, "read", "a read was refused");
    return {
      drifts: await readDrifts(app.baseline),
      free: levels.data.map(({ locationId, quantity }) => ({
        at: locationId,
        quantity,
      })),
      offered: near.pickup !== null,
      orders: orders.data.map(viewOf),
      version: near.version,
    };
  },
});
type Hosts = { shop: typeof shopHost };

const REFUSED: Record<Act["op"], readonly string[]> = {
  advance: [
    "INVALID_FULFILLMENT_TRANSITION",
    "ORDER_NOT_PAID",
    "PICKUP_NOT_SHIPPED",
  ],
  collect: [
    "CHECKOUT_IN_PROGRESS",
    "INSUFFICIENT_STOCK",
    "PATCH_REJECTED",
    "PICKUP_NOT_OFFERED",
  ],
  move: [
    "FULFILLMENT_NOT_FOUND",
    "FULFILLMENT_NOT_MOVABLE",
    "LOCATION_LACKS_STOCK",
    "ORDER_NOT_PAID",
    "PICKUP_NOT_MOVABLE",
  ],
  offer: ["VERSION_CONFLICT"],
  pay: [],
  ship: ["CHECKOUT_IN_PROGRESS", "INSUFFICIENT_STOCK", "PATCH_REJECTED"],
};

const choicesOf = (s: Snap, app: DeepReadonly<App>): Choice<Act>[] => [
  ...app.buyers.flatMap((_, buyer) => [
    choice<Act>({ op: "collect", at: app.near, buyer }, 4),
    choice<Act>({ op: "collect", at: app.far, buyer }, 2),
    choice<Act>({ op: "ship", buyer }, 2),
  ]),
  choice<Act>({ op: "offer", on: !s.offered, version: s.version }, 5),
  ...s.orders.flatMap((order) => {
    if (order.status === "PENDING") {
      return [choice<Act>({ op: "pay", order }, 9)];
    }
    return order.status === "PAID"
      ? order.parcels.flatMap(({ at, id: parcelId, status }) => {
          const base = { orderId: order.id, parcelId };
          const to = at === app.near ? app.far : app.near;
          return [
            choice<Act>(
              { op: "advance", ...base, step: "PREPARED" },
              status === "PENDING" ? 9 : 1,
            ),
            choice<Act>({ op: "advance", ...base, step: "SHIPPED" }),
            choice<Act>(
              { op: "advance", ...base, step: "DELIVERED" },
              status === "PREPARED" ? 9 : 1,
            ),
            choice<Act>({ op: "move", ...base, to }),
          ];
        })
      : [];
  }),
];

const checkOrders = (s: DeepReadonly<Snap>) => {
  for (const order of s.orders) {
    const seen = JSON.stringify(order);
    if (order.delivery === "HOME") {
      assert(order.address && !order.at, "a-delivery-has-an-address", seen);
      continue;
    }
    const [parcel, ...others] = order.parcels;
    assert(
      parcel && !others.length && parcel.at === order.at,
      "one-parcel-where-it-is-collected",
      seen,
    );
    assert(!(order.address || order.shipping), "a-pickup-is-free", seen);
    assert(!parcel.shipped, "a-pickup-never-ships", seen);
  }
  for (const { at, quantity } of s.free) {
    assert(quantity >= 0, "never-oversold", `${at} ${quantity}`);
  }
};

const checkRound = (w: CheckWorld<DeepReadonly<State>, Hosts>) => {
  const s = w.snapshots.shop;
  const { before, replies } = roundOf(w);
  const { near } = w.apps.shop;
  const toggled = replies.some(({ op }) => op === "offer");
  for (const r of replies) {
    if (r.op !== "collect" || !before) {
      continue;
    }
    const placed = s.orders.find(({ id }) => id === r.placed);
    if (r.status === 201) {
      expect(placed?.at, "collected-where-asked").toEqual(r.at);
    }
    const closed = r.at === near && !before.offered;
    if (!toggled) {
      const refused = r.code === "PICKUP_NOT_OFFERED";
      assert(
        closed ? r.status !== 201 : !refused,
        "refused-only-where-not-offered",
        JSON.stringify(r),
      );
    } else if (r.at === near) {
      w.collect("collect-vs-offer");
    }
    if (r.code === "INSUFFICIENT_STOCK") {
      const elsewhere = before.free.some(
        ({ at, quantity }) => at !== r.at && quantity > 0,
      );
      w.collect(elsewhere ? "short-here-only" : "short");
    }
  }
  if (s.orders.some((o) => o.at && o.parcels[0]?.status === "DELIVERED")) {
    w.collect("collected");
  }
};

export default test<Act, State, Hosts>({
  id: "pickup",
  description:
    "An order to collect is one free parcel at a location that offers it and holds all of it.",
  maxSteps: 16,
  concurrency: 2,
  cover: { "collect-vs-offer": 10, "short-here-only": 5, collected: 10 },
  hosts: { shop: shopHost },
  state: () => ({ round: newRound() }),
  choices: (w) => choicesOf(w.snapshots.shop as Snap, w.apps.shop),
  act(w, a) {
    startRound(w, w.snapshots.shop);
    w.hosts.shop.send(a);
  },
  reply(w, _sent, raw) {
    const r = raw as Reply;
    w.state.round.replies.push(r);
    const known =
      r.status === 200 ||
      r.status === 201 ||
      REFUSED[r.op].includes(r.code ?? "");
    assert(known, `${r.op}-outcome`, JSON.stringify(r));
  },
  check(w) {
    assertNoDrift(w.snapshots.shop.drifts);
    checkOrders(w.snapshots.shop);
    checkRound(w);
  },
});
