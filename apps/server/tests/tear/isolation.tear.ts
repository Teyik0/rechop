import type { CheckWorld, DeepReadonly } from "@anomaly/tear/mbt";
import { assert, choice, expect, host, test } from "@anomaly/tear/mbt";
import type * as DiscountModel from "@rechop/server/modules/discounts/model";
import type * as OrderModel from "@rechop/server/modules/orders/model";

import { newMerchant, query, spiceWorldMerchant } from "./clients";
import {
  newDiscount,
  newShop,
  newSingle,
  percentOff,
  uniqueName,
} from "./fixtures";
import { testDb } from "./harness";
import type { Outcome } from "./invariants";
import {
  assertNoDrift,
  assertOneWinner,
  codeOf,
  driftBaseline,
  readDrifts,
} from "./invariants";
import { payWebhook } from "./orders";

const { PUBLIC_ORIGIN_HEADER } = await import("@rechop/server/client");
const { FIRST_ORDER_NUMBER } =
  await import("@rechop/server/modules/orders/constants");
const { createSession, createTestProducts, shippingAddress, shopperAt } =
  await import("../utils/helper");

const PARTIES = [0, 1] as const;
type Party = (typeof PARTIES)[number];
const other = (party: Party): Party => (party === 0 ? 1 : 0);
type Kind = "product" | "discount";
const KINDS: readonly Kind[] = ["product", "discount"];
const STARTS = new Date("2026-01-01T00:00:00.000Z");
/** The values an owner's edits move between, per kind: the first is where they start. */
const VALUES = {
  product: ["DRAFT", "ARCHIVED"],
  discount: [10, 20, 30],
} as const;

type Value = string | number;
/** An edit by the owner, or a patch or delete by the other merchant. */
type TenantAct = {
  op: "edit" | "patch" | "delete";
  owner: Party;
  kind: Kind;
  version: number;
  to: Value;
};
type Held = { version: number; value: Value };
type TenantSnap = { held: Held[][]; drifts: Record<string, string> };
type Done = Outcome & Omit<TenantAct, "version" | "to">;
interface TenantState {
  /** The accepted edits of each owner's resource, and the value of the last. */
  accepted: Record<string, { bumps: number; value: Value }>;
  round: { step: number; replies: Done[] };
}

const rule = (percent: number): DiscountModel.patchBody => ({
  ...{ kind: "PERCENT", percent, amounts: [], storeIds: null },
  ...{ appliesTo: "ORDER", oncePerCustomer: false, active: true },
  ...{ startsAt: STARTS, endsAt: null },
});

/** A merchant owning a draft product and a percent-off discount offered everywhere. */
const openParty = async () => {
  const { api, organizationId: org } = await newMerchant();
  const [product] = await createTestProducts(testDb, 1, "DRAFT", org);
  const code = uniqueName("own", "-").toUpperCase();
  const offer = { ...percentOff(10, { code, storeIds: [] }), storeIds: null };
  const discount = await newDiscount(api, { ...offer, startsAt: STARTS });
  const ids = { product: product?.id ?? "", discount: discount.id };
  const { version } = discount;
  const versions = { product: product?.version ?? 0, discount: version };
  return { api, ids, versions };
};
const openTenants = async () => {
  const parties = [await openParty(), await openParty()] as const;
  return { parties, baseline: await driftBaseline() };
};

type Tenants = Awaited<ReturnType<typeof openTenants>>;
const tenantHost = host<Tenants, TenantAct, Outcome, TenantSnap>({
  open: openTenants,
  async act(app, a) {
    const id = app.parties[a.owner].ids[a.kind];
    const { api } = app.parties[a.op === "edit" ? a.owner : other(a.owner)];
    const product = api.products({ id });
    const discount = api.discounts({ id });
    if (a.op === "delete") {
      const { error, status } = await (a.kind === "product"
        ? product.delete()
        : discount.delete());
      return { status, code: codeOf(error) };
    }
    const at = { headers: { "x-version": a.version } };
    const { error, status } = await (a.kind === "product"
      ? product.patch(
          { status: a.to === "ARCHIVED" ? "ARCHIVED" : "DRAFT" },
          at,
        )
      : discount.patch(rule(Number(a.to)), at));
    return { status, code: codeOf(error) };
  },
  async observe(app) {
    const held = await Promise.all(
      app.parties.map(async ({ api, ids }) => {
        const [p, d] = await Promise.all([
          api.products({ id: ids.product }).get(query),
          api.discounts({ id: ids.discount }).get(),
        ]);
        return [
          { version: p.data?.version ?? -1, value: p.data?.status ?? "" },
          { version: d.data?.version ?? -1, value: d.data?.percent ?? 0 },
        ];
      }),
    );
    return { held, drifts: await readDrifts(app.baseline) };
  },
});
type TenantHosts = { tenants: typeof tenantHost };

/** Each merchant edits its own product and discount while the other one tries to patch or delete them. */
export default test<TenantAct, TenantState, TenantHosts>({
  id: "isolation-tenants",
  maxSteps: 10,
  concurrency: 2,
  cover: { "own-race": 10, "edit-vs-attack": 20 },
  hosts: { tenants: tenantHost },
  state: () => ({ round: { step: 0, replies: [] }, accepted: {} }),
  choices: ({ snapshots: { tenants: s } }) => {
    const held = PARTIES.flatMap((owner) =>
      KINDS.map((kind, k) => {
        const { version = 0, value = "" } = s.held[owner]?.[k] ?? {};
        const to = VALUES[kind].filter((one) => one !== value);
        return { owner, kind, version, to };
      }),
    );
    return [
      ...held.flatMap(({ to, ...on }) =>
        to.map((one) => choice<TenantAct>({ op: "edit", ...on, to: one }, 2)),
      ),
      ...held.flatMap(({ to: [one = ""], ...on }) =>
        (["patch", "delete"] as const).map((op) =>
          choice<TenantAct>({ op, ...on, to: one }),
        ),
      ),
    ];
  },
  act(w, a) {
    if (w.state.round.step !== w.step) {
      w.state.round = { step: w.step, replies: [] };
    }
    w.hosts.tenants.send(a);
  },
  reply(w, { action: a }, raw) {
    const r = raw as Outcome;
    const { op, owner, kind } = a;
    w.state.round.replies.push({ op, owner, kind, ...r });
    if (op !== "edit") {
      const code = `${kind.toUpperCase()}_NOT_FOUND`;
      expect(r, "foreign-write-not-found").toEqual({ status: 404, code });
      return;
    }
    const stale = r.status === 409 && r.code === "VERSION_CONFLICT";
    assert(r.status === 200 || stale, "own-edit-outcome", JSON.stringify(r));
    if (r.status === 200) {
      const key = `${a.owner}:${a.kind}`;
      const bumps = (w.state.accepted[key]?.bumps ?? 0) + 1;
      w.state.accepted[key] = { bumps, value: a.to };
    }
  },
  check(w) {
    const s = w.snapshots.tenants;
    assertNoDrift(s.drifts);
    for (const owner of PARTIES) {
      const { versions } = w.apps.tenants.parties[owner];
      for (const [k, kind] of KINDS.entries()) {
        const accepted = w.state.accepted[`${owner}:${kind}`];
        expect(s.held[owner]?.[k], "version-counts-own-edits").toEqual({
          version: versions[kind] + (accepted?.bumps ?? 0),
          value: accepted?.value ?? VALUES[kind][0],
        });
        const round =
          w.state.round.step === w.step ? w.state.round.replies : [];
        const on = round.filter((r) => r.owner === owner && r.kind === kind);
        const edits = on.filter(({ op }) => op === "edit");
        if (edits.length === 2) {
          w.collect("own-race");
          const stale = { status: 409, code: "VERSION_CONFLICT" };
          assertOneWinner(edits, stale, "own-race-one-winner");
        }
        if (edits.length === 1 && on.length === 2) {
          w.collect("edit-vs-attack");
        }
      }
    }
  },
});

type Order = Pick<
  OrderModel.orderResult,
  "id" | "stripeSessionId" | "totalAmount" | "number" | "status" | "storeId"
>;
type StoreAct =
  | { op: "add"; shop: Party }
  | { op: "checkout"; shop: Party; total: number }
  | { op: "pay"; shop: Party; order: Order }
  | { op: "foreignSet"; shop: Party; lineId: string };
type StoreReply = Outcome & { storeId: string | null };
type Line = { id: string; quantity: number; unitPrice: number };
type Shelf = {
  lines: Line[];
  total: number;
  orders: Order[];
  listed: string[];
};
type StoreSnap = { shops: Shelf[]; drifts: Record<string, string> };
type Moved = Outcome & { op: StoreAct["op"]; shop: Party };
type StoreState = { round: { step: number; replies: Moved[] } };
const PRICES = [1000, 1300] as const;
const FOREIGN_QUANTITY = 99;

/** One customer with a cart in two stores of one merchant, which price the same spice apart. */
const openStores = async () => {
  const { api } = await spiceWorldMerchant();
  const shops = [await newShop(api), await newShop(api)] as const;
  const prices = { [shops[0].id]: PRICES[0], [shops[1].id]: PRICES[1] };
  const item = await newSingle(api, { prices, quantity: 500 });
  const { cookie } = await createSession(testDb, "customer");
  const at = ({ id, origin }: (typeof shops)[number]) =>
    shopperAt({ cookie, [PUBLIC_ORIGIN_HEADER]: origin }, id);
  const shoppers = [await at(shops[0]), await at(shops[1])] as const;
  return { api, item, shops, shoppers, baseline: await driftBaseline() };
};

type Stores = Awaited<ReturnType<typeof openStores>>;
const storeHost = host<Stores, StoreAct, StoreReply, StoreSnap>({
  open: openStores,
  async act(app, a) {
    const { cart, checkout } = app.shoppers[a.shop];
    if (a.op === "pay") {
      return { status: await payWebhook(a.order), code: null, storeId: null };
    }
    if (a.op === "checkout") {
      const expected = { total: a.total, currency: "EUR" as const };
      const body = { shippingAddress, expected };
      const { data, error, status } = await checkout.post(body, query);
      const storeId = data?.order.storeId ?? null;
      return { status, code: codeOf(error), storeId };
    }
    const items =
      a.op === "add"
        ? { add: [{ variantId: app.item.variantId, quantity: 1 }] }
        : { set: [{ id: a.lineId, quantity: FOREIGN_QUANTITY }] };
    const { error, status } = await cart.patch({ items }, query);
    return { status, code: codeOf(error), storeId: null };
  },
  async observe(app) {
    const shops = await Promise.all(
      PARTIES.map(async (shop) => {
        const { cart, orders } = app.shoppers[shop];
        const storeId = app.shops[shop].id;
        const [mine, all, listed] = await Promise.all([
          cart.get(query),
          app.api.orders.get({ query: { storeId, take: 100 } }),
          orders.get({ query: {} }),
        ]);
        const error = [mine, all, listed].map((read) => read.error?.value);
        assert(mine.data && all.data && listed.data, "read-shop", `${error}`);
        return {
          lines: mine.data.lines.map(({ id, quantity, unitPrice }) => ({
            ...{ id: id ?? "", quantity, unitPrice },
          })),
          total: mine.data.totalAmount,
          orders: all.data.map(
            ({ id, stripeSessionId, totalAmount, ...o }) => ({
              ...{ id, stripeSessionId, totalAmount },
              ...{ number: o.number, status: o.status, storeId: o.storeId },
            }),
          ),
          listed: listed.data.map(({ id }) => id).toSorted(),
        };
      }),
    );
    return { shops, drifts: await readDrifts(app.baseline) };
  },
});
type StoreHosts = { stores: typeof storeHost };

/** Every store shows its own prices and orders, whatever happened in the other. */
const checkStores = (w: CheckWorld<DeepReadonly<StoreState>, StoreHosts>) => {
  const s = w.snapshots.stores;
  assertNoDrift(s.drifts);
  for (const shop of PARTIES) {
    const { lines = [], orders = [], listed } = s.shops[shop] ?? {};
    const storeId = w.apps.stores.shops[shop].id;
    const prices = lines.map(({ unitPrice }) => unitPrice);
    const price = PRICES[shop] ?? 0;
    expect(prices, "priced-by-its-store").toEqual(lines.map(() => price));
    const quantities = lines.map(({ quantity }) => quantity);
    assert(!quantities.includes(FOREIGN_QUANTITY), "foreign-set-never-lands");
    const stores = orders.map((order) => order.storeId);
    expect(stores, "orders-of-the-store").toEqual(orders.map(() => storeId));
    const paid = orders.filter(({ status }) => status === "PAID");
    const paidIds = paid.map(({ id }) => id).toSorted();
    expect(listed, "customer-sees-this-store-orders").toEqual(paidIds);
    const numbers = orders
      .map(({ number }) => number)
      .toSorted((x, y) => x - y);
    const run = orders.map((_, index) => FIRST_ORDER_NUMBER + index);
    expect(numbers, "order-numbers-per-store").toEqual(run);
  }
  const [one = [], two = []] = s.shops.map(({ lines }) =>
    lines.map(({ id }) => id),
  );
  assert(!one.some((id) => two.includes(id)), "carts-apart", `${one} ${two}`);
};

/** One customer adds, checks out and pays in two stores, and sends one store the other's line ids. */
export const stores = test<StoreAct, StoreState, StoreHosts>({
  id: "isolation-stores",
  maxSteps: 10,
  concurrency: 2,
  cover: { "checkout-both": 10, "paid-in-both": 10, "foreign-set": 20 },
  hosts: { stores: storeHost },
  state: () => ({ round: { step: 0, replies: [] } }),
  choices: ({ snapshots: { stores: s } }) => {
    const shop = (index: Party) =>
      s.shops[index] ?? { lines: [], total: 0, orders: [] };
    return [
      ...PARTIES.filter((i) => shop(i).lines.length).map((i) =>
        choice<StoreAct>({ op: "checkout", shop: i, total: shop(i).total }, 3),
      ),
      ...PARTIES.map((i) => choice<StoreAct>({ op: "add", shop: i }, 2)),
      ...PARTIES.flatMap((i) =>
        shop(i)
          .orders.filter(({ status }) => status === "PENDING")
          .map((order) => choice<StoreAct>({ op: "pay", shop: i, order })),
      ),
      ...PARTIES.flatMap((i) =>
        shop(other(i)).lines.map(({ id }) =>
          choice<StoreAct>({ op: "foreignSet", shop: i, lineId: id }),
        ),
      ),
    ];
  },
  act(w, a) {
    if (w.state.round.step !== w.step) {
      w.state.round = { step: w.step, replies: [] };
    }
    w.hosts.stores.send(a);
  },
  reply(w, { action: a }, raw) {
    const r = raw as StoreReply;
    w.state.round.replies.push({ op: a.op, shop: a.shop, ...r });
    const storeId = w.apps.stores.shops[a.shop].id;
    const placed = r.status === 201 && r.storeId === storeId;
    const allowed = {
      add: r.status === 200,
      checkout: placed || (r.status === 409 && r.code === "PRICE_CHANGED"),
      pay: r.status === 200 || r.status === null,
      foreignSet: r.status === 422 && r.code === "PATCH_REJECTED",
    };
    assert(allowed[a.op], `${a.op}-outcome`, JSON.stringify(r));
  },
  check(w) {
    checkStores(w);
    const { step, replies } = w.state.round;
    const round = step === w.step ? replies : [];
    const placed = (shop: Party) =>
      round.some(
        (r) => r.op === "checkout" && r.shop === shop && r.status === 201,
      );
    if (placed(0) && placed(1)) {
      w.collect("checkout-both");
    }
    const paid = w.snapshots.stores.shops.filter(({ orders }) =>
      orders.some(({ status }) => status === "PAID"),
    );
    if (paid.length === 2) {
      w.collect("paid-in-both");
    }
    if (round.some(({ op }) => op === "foreignSet")) {
      w.collect("foreign-set");
    }
  },
});
