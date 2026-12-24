import type { CheckWorld, Choice, DeepReadonly } from "@anomaly/tear/mbt";
import { assert, choice, expect, host, test } from "@anomaly/tear/mbt";
import type * as OrderModel from "@rechop/server/modules/orders/model";

import { newMerchant, newShopper, query } from "./clients";
import {
  newLocation,
  newShop,
  newSingle,
  placeOrder,
  sendStock,
} from "./fixtures";
import type { Outcome } from "./invariants";
import { assertNoDrift, codeOf, driftBaseline, readDrifts } from "./invariants";
import { payWebhook } from "./orders";
import type { Round } from "./rounds";
import { newRound, roundOf, startRound } from "./rounds";

const TOTAL = 3;
const MOVE_LOST: readonly string[] = [
  "LOCATION_LACKS_STOCK",
  "LOCATION_NOT_FOUND",
];
const LIST_WRITES: readonly string[] = ["delete", "sell"];
const DELETE_LOST: readonly string[] = [
  "LOCATION_HOLDS_STOCK",
  "LOCATION_IN_USE",
  "LAST_STORE_LOCATION",
];

interface Parcel {
  at: string;
  id: string;
  orderId: string;
  quantity: number;
  status: OrderModel.FulfillmentStatus;
}
type Act =
  | { op: "prepare"; parcel: Parcel }
  | { op: "move"; parcel: Parcel; to: string }
  | { op: "transfer"; from: string; quantity: number; to: string }
  | { op: "sell"; locations: string[]; version: number }
  | { op: "tick"; locationId: string; sells: boolean; version: number }
  | { op: "delete"; locationId: string };
type Reply = Act & Outcome;
interface Snap {
  drifts: Record<string, string>;
  levels: { at: string; free: number; onHand: number; reserved: number }[];
  locations: string[];
  parcels: Parcel[];
  sells: boolean;
  sold: string[];
  version: number;
  versions: Record<string, number>;
}
interface State {
  round: Round<Reply, Snap>;
}

const openShop = async () => {
  const { api } = await newMerchant();
  const [a, b, c] = [
    await newLocation(api),
    await newLocation(api),
    await newLocation(api),
  ];
  const shop = await newShop(api, { locations: [a, b] });
  const prices = { [shop.id]: 1000 };
  const item = await newSingle(api, { prices, quantity: TOTAL, locationId: a });
  await sendStock(api, item.inventoryId, { from: a, quantity: 1, to: b });
  const buyers = [await newShopper(shop), await newShopper(shop)];
  const items = [{ variantId: item.variantId, quantity: 1 }];
  await Promise.all(buyers.map((buyer) => placeOrder(buyer, items)));
  const placed = await api.orders.get({ query: { storeId: shop.id } });
  await Promise.all((placed.data ?? []).map(payWebhook));
  const baseline = await driftBaseline();
  return { api, baseline, item, places: [a, b, c], shop };
};
type App = Awaited<ReturnType<typeof openShop>>;

const call = async ({ api, item, shop }: App, a: Act) => {
  if (a.op === "delete") {
    return await api.locations({ locationId: a.locationId }).delete();
  }
  if (a.op === "sell") {
    return await api
      .stores({ storeId: shop.id })
      .patch(
        { locations: a.locations },
        { headers: { "x-version": a.version } },
      );
  }
  if (a.op === "tick") {
    const stores = { [a.sells ? "add" : "remove"]: [shop.id] };
    return await api
      .locations({ locationId: a.locationId })
      .patch({ stores }, { headers: { "x-version": a.version } });
  }
  if (a.op === "transfer") {
    const { from, quantity, to } = a;
    return await api
      .inventories({ id: item.inventoryId })
      .transfers.post({ from, quantity, to });
  }
  const parcel = api
    .orders({ id: a.parcel.orderId })
    .fulfillments({ fulfillmentId: a.parcel.id });
  return a.op === "move"
    ? await parcel.move.post({ locationId: a.to })
    : await parcel.patch({ status: "PREPARED" });
};

const shopHost = host<App, Act, Reply, Snap>({
  open: openShop,
  async act(app, a) {
    const { error, status } = await call(app, a);
    return { ...a, status, code: codeOf(error) };
  },
  async observe({ api, baseline, item, places, shop }) {
    const storeId = shop.id;
    const [locations, store, levels, orders, shown] = await Promise.all([
      api.locations.get(),
      api.stores({ storeId }).get(),
      api.inventories({ id: item.inventoryId }).levels.get(),
      api.orders.get({ query: { storeId } }),
      api.stores({ storeId }).products({ id: item.productId }).get(query),
    ]);
    assert(locations.data, "read-locations", `${locations.status}`);
    assert(store.data, "read-store", `${store.status}`);
    assert(levels.data, "read-levels", `${levels.status}`);
    assert(orders.data, "read-orders", `${orders.status}`);
    assert(shown.data, "read-shop-product", `${shown.status}`);
    return {
      locations: locations.data
        .map(({ id }) => id)
        .filter((id) => places.includes(id)),
      versions: Object.fromEntries(
        locations.data.map(({ id, version }) => [id, version]),
      ),
      sold: [...store.data.locations],
      version: store.data.version,
      levels: levels.data.map(({ locationId, onHand, quantity, reserved }) => ({
        at: locationId,
        free: quantity,
        onHand,
        reserved,
      })),
      parcels: orders.data.flatMap(({ fulfillments, id: orderId }) =>
        fulfillments.map(({ id, items, location, status }) => ({
          at: location.id,
          id,
          orderId,
          quantity: items.reduce(
            (sum, { quantity }) => sum + (quantity ?? 0),
            0,
          ),
          status,
        })),
      ),
      sells: shown.data.stockState !== "out",
      drifts: await readDrifts(baseline),
    };
  },
});
type Hosts = { shop: typeof shopHost };

const choices = (s: Snap): Choice<Act>[] => [
  ...s.parcels.flatMap((parcel) => [
    ...(parcel.status === "PENDING"
      ? [choice<Act>({ op: "prepare", parcel })]
      : []),
    ...s.locations
      .filter((to) => to !== parcel.at)
      .map((to) => choice<Act>({ op: "move", parcel, to }, 5)),
  ]),
  ...s.levels.flatMap(({ at: from, free: quantity }) =>
    s.locations
      .filter((to) => to !== from && quantity > 0)
      .map((to) => choice<Act>({ op: "transfer", from, quantity, to })),
  ),
  ...s.locations.flatMap((locationId) => {
    const others = s.sold.filter((id) => id !== locationId);
    const locations =
      others.length === s.sold.length ? [...others, locationId] : others;
    return [
      choice<Act>({ op: "delete", locationId }, 4),
      ...(locations.length
        ? [choice<Act>({ op: "sell", locations, version: s.version }, 3)]
        : []),
      choice<Act>(
        {
          op: "tick",
          locationId,
          sells: !s.sold.includes(locationId),
          version: s.versions[locationId] ?? 0,
        },
        5,
      ),
    ];
  }),
];

const levelAt = (s: DeepReadonly<Snap>, at: string) =>
  s.levels.find((level) => level.at === at) ?? {
    free: 0,
    onHand: 0,
    reserved: 0,
  };

const unitsIn = (parcels: readonly DeepReadonly<Parcel>[]) =>
  parcels.reduce((total, { quantity }) => total + quantity, 0);

const checkStock = (s: DeepReadonly<Snap>) => {
  assertNoDrift(s.drifts);
  const prepared = s.parcels.filter(({ status }) => status === "PREPARED");
  const stored = s.levels.reduce((total, level) => total + level.onHand, 0);
  expect(stored + unitsIn(prepared), "units-conserved").toEqual(TOTAL);
  for (const { at, reserved } of s.levels) {
    const here = s.parcels.filter((p) => p.status === "PENDING" && p.at === at);
    expect(reserved, "reserved-by-pending-parcels").toEqual(unitsIn(here));
  }
  const stocked = s.levels.filter(({ onHand }) => onHand > 0);
  const used = [...stocked, ...s.parcels].map(({ at }) => at).concat(s.sold);
  const lost = used.filter((at) => !s.locations.includes(at));
  expect(lost, "used-locations-exist").toEqual([]);
  const free = s.sold.reduce((total, at) => total + levelAt(s, at).free, 0);
  expect(s.sells, "store-sells-its-locations").toEqual(free > 0);
};

type Sent<Op extends Act["op"]> = DeepReadonly<
  Extract<Act, { op: Op }> & Outcome
>;
const listAfter = (sold: readonly string[], r: DeepReadonly<Reply>) => {
  if (r.op === "sell") {
    return r.locations;
  }
  if (r.op === "tick") {
    const others = sold.filter((id) => id !== r.locationId);
    return r.sells && !sold.includes(r.locationId)
      ? [...sold, r.locationId]
      : r.sells
        ? sold
        : others;
  }
  return r.op === "delete" ? sold.filter((id) => id !== r.locationId) : sold;
};
const checkUnraced = (
  before: DeepReadonly<Snap>,
  r: DeepReadonly<Reply>,
  listEdited: boolean,
) => {
  if (r.op === "move") {
    const fits = levelAt(before, r.to).free >= r.parcel.quantity;
    expect(r.status, "move-needs-free-stock").toEqual(fits ? 200 : 409);
  }
  if (r.op === "delete" && !listEdited) {
    const { locationId: at } = r;
    const empty =
      levelAt(before, at).onHand === 0 &&
      before.parcels.every((parcel) => parcel.at !== at) &&
      before.sold.some((id) => id !== at);
    expect(r.status, "delete-needs-an-empty-place").toEqual(empty ? 200 : 409);
  }
};

const checkRound = (w: CheckWorld<DeepReadonly<State>, Hosts>) => {
  const s = w.snapshots.shop;
  const { before, replies } = roundOf(w);
  if (!before) {
    return;
  }
  const of = <Op extends Act["op"]>(op: Op) =>
    replies.filter((r): r is Sent<Op> & DeepReadonly<Reply> => r.op === op);
  const deletes = of("delete");
  const gone = deletes.flatMap((r) => (r.status === 200 ? r.locationId : []));
  expect(s.locations, "only-deleted-places-go").toEqual(
    before.locations.filter((id) => !gone.includes(id)),
  );
  const edits = of("sell").filter(({ status }) => status === 200);
  const done = replies.filter(({ status }) => status === 200);
  const orders = [done, done.toReversed()].map((sent) =>
    sent.reduce<readonly string[]>(listAfter, before.sold),
  );
  assert(
    orders.some((ids) => `${ids}` === `${s.sold}`),
    "list-stored",
    `${s.sold}`,
  );
  const ticks = of("tick");
  const linked = replies.filter(
    ({ op }) => op === "tick" || LIST_WRITES.includes(op),
  );
  if (ticks[0] && linked.length === 1) {
    const [{ locationId, sells, status }] = ticks;
    const last = !sells && before.sold.every((id) => id === locationId);
    expect(status, "a-store-keeps-one-location").toEqual(last ? 409 : 200);
  }
  if (ticks.length && ticks.length < replies.length) {
    for (const { op } of replies.filter((r) => LIST_WRITES.includes(r.op))) {
      w.collect(`tick-vs-${op}`);
    }
  }
  const moves = of("move");
  const rivals = replies.filter(({ op }) => op !== "sell" && op !== "tick");
  if (rivals[0] && rivals.length === 1) {
    checkUnraced(before, rivals[0], replies.length > 1);
  }
  for (const { parcel, status, to } of moves) {
    const now = s.parcels.filter(({ orderId }) => orderId === parcel.orderId);
    const same = moves.filter((r) => r.parcel.orderId === parcel.orderId);
    if (same.length === 1) {
      const at = status === 200 ? to : parcel.at;
      expect(
        now.map((one) => one.at),
        "parcel-where-it-was-sent",
      ).toEqual([at]);
    }
    const stocked = (id: string) =>
      [parcel.at, to].includes(id) && levelAt(before, id).onHand > 0;
    if (deletes.some((r) => stocked(r.locationId))) {
      w.collect("move-vs-delete");
    }
    const touched = (ids: readonly string[]) =>
      [parcel.at, to].some(
        (id) => ids.includes(id) !== before.sold.includes(id),
      );
    if (status === 200 && edits.some((r) => touched(r.locations))) {
      w.collect("move-vs-sell");
    }
  }
  if (gone.length) {
    w.collect("place-deleted");
  }
};

export default test<Act, State, Hosts>({
  id: "locations-parcels",
  description:
    "Parcels and stock keep their place while locations are deleted, take or leave their store, and the store changes the ones it sells from.",
  maxSteps: 12,
  concurrency: 2,
  cover: {
    "move-vs-delete": 10,
    "move-vs-sell": 10,
    "place-deleted": 10,
    "tick-vs-delete": 10,
    "tick-vs-sell": 10,
  },
  hosts: { shop: shopHost },
  state: () => ({ round: newRound() }),
  choices: (w) => choices(w.snapshots.shop),
  act(w, a) {
    startRound(w, w.snapshots.shop);
    w.hosts.shop.send(a);
  },
  reply(w, _sent, raw) {
    const r = raw as Reply;
    w.state.round.replies.push(r);
    const lost = (...codes: string[]) => codes.includes(r.code ?? "");
    const allowed = {
      delete: lost(...DELETE_LOST, "LOCATION_NOT_FOUND"),
      move: lost(...MOVE_LOST, "FULFILLMENT_NOT_FOUND"),
      prepare: lost("FULFILLMENT_NOT_FOUND", "INVALID_FULFILLMENT_TRANSITION"),
      sell: lost("PATCH_REJECTED", "VERSION_CONFLICT"),
      tick: lost(
        ...(r.op === "tick" && r.sells ? [] : ["LAST_STORE_LOCATION"]),
        "LOCATION_NOT_FOUND",
        "VERSION_CONFLICT",
      ),
      transfer: lost("INSUFFICIENT_STOCK", "LOCATION_NOT_FOUND"),
    };
    const done = r.status === 200;
    assert(done || allowed[r.op], `${r.op}-outcome`, JSON.stringify(r));
  },
  check(w) {
    checkStock(w.snapshots.shop);
    checkRound(w);
  },
});
