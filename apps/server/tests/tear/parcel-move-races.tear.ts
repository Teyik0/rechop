import type { Choice } from "@anomaly/tear/mbt";

import { testDb } from "../tear/harness";
import { installStubs } from "../tear/stubs";

const { treaty } = await import("@elysia/eden");
const { inventoryRouter } = await import("@rechop/server/modules/inventories");
const { locationRouter, stockPoolRouter } =
  await import("@rechop/server/modules/locations");
const { ordersRouter } = await import("@rechop/server/modules/orders");
const { storeRouter } = await import("@rechop/server/modules/stores");
const { PUBLIC_ORIGIN_HEADER } = await import("@rechop/server/client");
const { originOf } = await import("@rechop/server/lib/hosts/origins");
const authPlugin = await import("@rechop/server/plugins/auth.plugin");
const { stripeClient } = await import("@rechop/server/lib/stripe");
const mbt = await import("@anomaly/tear/mbt");
const { choice, host, test } = mbt;
const assert: typeof mbt.assert = mbt.assert;
const helper = await import("../utils/helper");
const { serveDomains } = await import("../utils/stores");
const drift = await import("../utils/drift");
const { spiceWorldStoreId } = await import("../tear/harness");
const {
  createSession,
  createSessionCookie,
  createTestVariant,
  LOCALE,
  mockStripe,
  shippingAddress,
} = helper;
await mockStripe();

const MISSING_LOCATION_ID = "00000000-0000-4000-8000-000000000000";
const TRACKED_ROLES = ["near", "far", "away", "main"] as const;
const PROGRESS: Record<string, number> = {
  PENDING: 0,
  PREPARED: 1,
  SHIPPED: 2,
  DELIVERED: 3,
};

type VariantKey = "a" | "b" | "c";
type Cart = "a" | "b" | "ab" | "split";

type Act =
  | { op: "buy"; buyer: 0 | 1; cart: Cart }
  | { op: "pay"; orderId: string }
  | { op: "cancel"; orderId: string }
  | { op: "refund"; orderId: string }
  | {
      op: "move";
      orderId: string;
      parcelId: string;
      locationId: string;
      items?: string[];
    }
  | {
      op: "advance";
      orderId: string;
      parcelId: string;
      status: "PREPARED" | "SHIPPED" | "DELIVERED";
    }
  | {
      op: "transfer";
      variant: VariantKey;
      from: string;
      to: string;
      quantity: number;
    };

interface Reply {
  advanceOk?: boolean;
  code: string | null;
  missingOk?: boolean;
  moveReplacedOk?: boolean;
  status: number;
}

interface VariantInfo {
  id: string;
  initialOnHand: number;
  inventoryId: string;
}

interface Trial {
  awayId: string;
  farId: string;
  foreignId: string;
  mainId: string;
  nearId: string;
  orders: { id: string }[];
  origin: string;
  poolId: string;
  scenario: 0 | 1 | 2;
  storeId: string;
  variantKeys: VariantKey[];
  variants: Partial<Record<VariantKey, VariantInfo>>;
}

interface LevelSnap {
  locationId: string;
  onHand: number;
  reserved: number;
}

interface StockSnap {
  available: number;
  initialOnHand: number;
  inventoryId: string;
  key: VariantKey;
  levels: LevelSnap[];
  reserved: number;
  variantId: string;
}

interface ParcelItemSnap {
  orderItemId: string;
  quantity: number | null;
}

interface ParcelSnap {
  id: string;
  items: ParcelItemSnap[];
  locationId: string | null;
  status: string;
}

interface OrderSnap {
  fulfillments: ParcelSnap[];
  id: string;
  lines: { orderItemId: string; variantId: string; quantity: number }[];
  shipping: string | null;
  status: string;
}

interface Snap {
  drifts: {
    level: number;
    reserved: number;
    fulfillment: number;
    allocation: number;
    listing: number;
    priceListListing: number;
    surcharge: number;
    unusedPriceList: number;
    usage: number;
    discountUsed: number;
    orderDiscount: number;
    bundleStock: number;
    orderNumber: number;
    cartKey: number;
    storeStock: number;
  };
  orders: OrderSnap[];
  roles: {
    mainId: string;
    nearId: string;
    farId: string;
    awayId: string;
    foreignId: string;
  };
  scenario: 0 | 1 | 2;
  stocks: StockSnap[];
}

let webhookRequest = 0;
const webhookIp = () => {
  const current = webhookRequest;
  webhookRequest += 1;
  return `198.51.${Math.floor(current / 254) % 256}.${(current % 254) + 1}`;
};

let trialSequence = 0;

const lettersOf = (value: number) => {
  let n = value;
  let letters = "";
  do {
    letters = String.fromCharCode(97 + (n % 26)) + letters;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return letters;
};

const suffixOf = (seed: bigint) => {
  const alphabet = "abcdefghijklmnopqrstuvwxyz";
  let rest = seed < 0n ? -seed : seed;
  let suffix = "";
  for (let index = 0; index < 12; index += 1) {
    suffix += alphabet[Number(rest % 26n)];
    rest /= 26n;
  }
  return suffix;
};

const scenarioOf = (seed: bigint): 0 | 1 | 2 => {
  const rest = seed < 0n ? -seed : seed;
  return Number(rest % 3n) as 0 | 1 | 2;
};

const problemCode = (error: unknown): string | null => {
  if (typeof error !== "object" || error === null || !("value" in error)) {
    return null;
  }
  const { value } = error as { value?: unknown };
  if (typeof value !== "object" || value === null || !("code" in value)) {
    return null;
  }
  const { code } = value as { code?: unknown };
  return typeof code === "string" ? code : null;
};

const missingOf = (error: unknown): unknown => {
  if (typeof error !== "object" || error === null || !("value" in error)) {
    return undefined;
  }
  const { value } = error as { value?: unknown };
  if (typeof value !== "object" || value === null || !("missing" in value)) {
    return undefined;
  }
  return (value as { missing?: unknown }).missing;
};

const missingOkFor = (code: string | null, rawMissing: unknown) => {
  if (code !== "LOCATION_LACKS_STOCK") {
    return true;
  }
  return (
    Array.isArray(rawMissing) &&
    rawMissing.length > 0 &&
    rawMissing.every((entry) => {
      if (typeof entry !== "object" || entry === null) {
        return false;
      }
      const missing = entry as {
        inventoryId?: unknown;
        needed?: unknown;
        available?: unknown;
      };
      return (
        typeof missing.inventoryId === "string" &&
        typeof missing.needed === "number" &&
        typeof missing.available === "number" &&
        missing.available >= 0 &&
        missing.needed > missing.available
      );
    })
  );
};

const driftsOf = async () => {
  const [
    level,
    reserved,
    fulfillment,
    allocation,
    listing,
    priceListListing,
    surcharge,
    unusedPriceList,
    usage,
    discountUsed,
    orderDiscount,
    bundleStock,
    orderNumber,
    cartKey,
    storeStock,
  ] = await Promise.all([
    drift.levelDrift(testDb),
    drift.reservedDrift(testDb),
    drift.fulfillmentDrift(testDb),
    drift.allocationDrift(testDb),
    drift.listingDrift(testDb),
    drift.priceListListingDrift(testDb),
    drift.surchargeDrift(testDb),
    drift.unusedPriceListDrift(testDb),
    drift.usageDrift(testDb),
    drift.discountUsedDrift(testDb),
    drift.orderDiscountDrift(testDb),
    drift.bundleStockDrift(testDb),
    drift.orderNumberDrift(testDb),
    drift.cartKeyDrift(testDb),
    drift.storeStockDrift(testDb),
  ]);
  return {
    level: level.length,
    reserved: reserved.length,
    fulfillment: fulfillment.length,
    allocation: allocation.length,
    listing: listing.length,
    priceListListing: priceListListing.length,
    surcharge: surcharge.length,
    unusedPriceList: unusedPriceList.length,
    usage: usage.length,
    discountUsed: discountUsed.length,
    orderDiscount: orderDiscount.length,
    bundleStock: bundleStock.length,
    orderNumber: orderNumber.length,
    cartKey: cartKey.length,
    storeStock: storeStock.length,
  };
};

async function ready() {
  const headers = { cookie: await createSessionCookie(testDb) };
  const [first, second] = await Promise.all([
    createSession(testDb, "customer"),
    createSession(testDb, "customer"),
  ]);
  const inventoriesApi = treaty(inventoryRouter, { headers });
  const locationsApi = treaty(locationRouter, { headers });
  const poolsApi = treaty(stockPoolRouter, { headers })["stock-pools"];
  const ordersApi = treaty(ordersRouter, { headers });
  const adminStores = treaty(storeRouter, { headers });
  const { data: startLocations, error: startError } =
    await locationsApi.locations.get();
  if (startError || !startLocations?.[0]) {
    throw new Error(`initial locations: ${JSON.stringify(startError)}`);
  }
  const foreignSession = await createSession(testDb, "member", {
    organization: "own",
  });
  const foreignLocationsApi = treaty(locationRouter, {
    headers: { cookie: foreignSession.cookie },
  });
  const { data: foreignLocations, error: foreignError } =
    await foreignLocationsApi.locations.get();
  if (foreignError) {
    throw new Error(`foreign locations: ${JSON.stringify(foreignError)}`);
  }
  let foreign = foreignLocations?.[0];
  if (!foreign) {
    const { data: created, error: createdError } =
      await foreignLocationsApi.locations.post({ name: "Foreign Place" });
    if (createdError || !created) {
      throw new Error(`foreign location: ${JSON.stringify(createdError)}`);
    }
    foreign = created;
  }
  return {
    headers,
    buyerCookies: [first.cookie, second.cookie] as [string, string],
    inventoriesApi,
    locationsApi,
    poolsApi,
    ordersApi,
    adminStores,
    mainId: startLocations[0].id,
    foreignId: foreign.id,
  };
}

let readyPromise: ReturnType<typeof ready> | undefined;
const ensureReady = () => {
  readyPromise ??= ready();
  return readyPromise;
};

interface StockPlan {
  initial: number;
  moves: { to: "near" | "far" | "away" | "main"; quantity: number }[];
}

const scenarioPlans = (
  scenario: 0 | 1 | 2,
): { keys: VariantKey[]; plans: Partial<Record<VariantKey, StockPlan>> } => {
  if (scenario === 0) {
    return {
      keys: ["a"],
      plans: {
        a: {
          initial: 5,
          moves: [
            { to: "near", quantity: 2 },
            { to: "far", quantity: 1 },
            { to: "away", quantity: 1 },
          ],
        },
      },
    };
  }
  if (scenario === 1) {
    return {
      keys: ["a", "b", "c"],
      plans: {
        a: {
          initial: 4,
          moves: [
            { to: "near", quantity: 3 },
            { to: "away", quantity: 1 },
          ],
        },
        b: {
          initial: 4,
          moves: [
            { to: "far", quantity: 3 },
            { to: "away", quantity: 1 },
          ],
        },
        c: {
          initial: 4,
          moves: [
            { to: "near", quantity: 3 },
            { to: "away", quantity: 1 },
          ],
        },
      },
    };
  }
  return {
    keys: ["a", "b"],
    plans: {
      a: {
        initial: 4,
        moves: [
          { to: "near", quantity: 2 },
          { to: "far", quantity: 1 },
          { to: "away", quantity: 1 },
        ],
      },
      b: {
        initial: 3,
        moves: [
          { to: "near", quantity: 2 },
          { to: "far", quantity: 1 },
        ],
      },
    },
  };
};

const cartNeeds = (cart: Cart): Partial<Record<VariantKey, number>> => {
  if (cart === "a") {
    return { a: 1 };
  }
  if (cart === "b") {
    return { b: 1 };
  }
  if (cart === "ab") {
    return { a: 1, b: 1 };
  }
  return { a: 2, b: 1, c: 1 };
};

const cartFor = (trial: Trial, cart: Cart) => {
  const needs = cartNeeds(cart);
  return (Object.entries(needs) as [VariantKey, number][]).flatMap(
    ([key, quantity]) => {
      const variant = trial.variants[key];
      if (!variant) {
        throw new Error(`missing variant ${key}`);
      }
      return [{ variantId: variant.id, quantity }];
    },
  );
};

const variantOf = (trial: Trial, key: VariantKey) => {
  const variant = trial.variants[key];
  if (!variant) {
    throw new Error(`missing variant ${key}`);
  }
  return variant;
};

const freeAt = (stock: StockSnap, locationId: string) => {
  const level = stock.levels.find(
    (entry) => entry.locationId === locationId,
  );
  return level ? level.onHand - level.reserved : 0;
};

const poolFree = (s: Snap, key: VariantKey) => {
  const stock = s.stocks.find((entry) => entry.key === key);
  if (!stock) {
    return 0;
  }
  return freeAt(stock, s.roles.nearId) + freeAt(stock, s.roles.farId);
};

const cartAvailable = (s: Snap, cart: Cart) => {
  const needs = cartNeeds(cart);
  return (Object.entries(needs) as [VariantKey, number][]).every(
    ([key, quantity]) => poolFree(s, key) >= quantity,
  );
};

const supportsCart = (scenario: 0 | 1 | 2, cart: Cart) => {
  if (scenario === 0) {
    return cart === "a";
  }
  if (scenario === 1) {
    return cart === "split";
  }
  return cart === "a" || cart === "b" || cart === "ab";
};

const targetsFor = (s: Snap, locationId: string, step: number) => {
  const preferred = [
    s.roles.awayId,
    s.roles.farId,
    s.roles.mainId,
    s.roles.nearId,
  ];
  const others = preferred.filter((id) => id !== locationId);
  if (others.length === 0) {
    return [];
  }
  const first = others[step % others.length] as string;
  const second = others[(step + 1) % others.length] as string;
  return first === second ? [first] : [first, second];
};

const moveChoice = (
  orderId: string,
  parcelId: string,
  locationId: string,
  items?: string[],
): Act => {
  if (items) {
    return { op: "move", orderId, parcelId, locationId, items };
  }
  return { op: "move", orderId, parcelId, locationId };
};

const choicesFor = (s: Snap, step: number): Choice<Act>[] => {
  const acts: Choice<Act>[] = [];
  const carts: Cart[] =
    s.scenario === 0
      ? ["a"]
      : s.scenario === 1
        ? ["split"]
        : ["a", "b", "ab"];
  for (const cart of carts) {
    if (!(supportsCart(s.scenario, cart) && cartAvailable(s, cart))) {
      continue;
    }
    acts.push(choice<Act>({ op: "buy", buyer: 0, cart }, 2));
    acts.push(choice<Act>({ op: "buy", buyer: 1, cart }, 2));
  }

  const ring = [s.roles.nearId, s.roles.farId, s.roles.awayId, s.roles.mainId];
  const transferStock = s.stocks[step % Math.max(s.stocks.length, 1)];
  if (transferStock) {
    for (const from of ring) {
      if (freeAt(transferStock, from) <= 0) {
        continue;
      }
      const index = ring.indexOf(from);
      const to = ring[(index + 1) % ring.length];
      if (!to || to === from) {
        continue;
      }
      acts.push(
        choice<Act>(
          {
            op: "transfer",
            variant: transferStock.key,
            from,
            to,
            quantity: 1,
          },
          1,
        ),
      );
    }
  }

  for (const order of s.orders) {
    if (order.status === "PENDING") {
      acts.push(choice<Act>({ op: "pay", orderId: order.id }, 3));
      acts.push(choice<Act>({ op: "cancel", orderId: order.id }, 1));
    }
    if (order.status === "PAID") {
      acts.push(choice<Act>({ op: "refund", orderId: order.id }, 1));
    }
    if (order.status !== "PAID") {
      const parcel = order.fulfillments[0];
      if (parcel) {
        acts.push(
          choice<Act>(
            moveChoice(order.id, parcel.id, s.roles.awayId),
            1,
          ),
        );
      }
      continue;
    }
    for (const [parcelIndex, parcel] of order.fulfillments.entries()) {
      if (!parcel.locationId) {
        continue;
      }
      const from = parcel.locationId;
      const targets = targetsFor(s, from, step);
      for (const target of targets) {
        acts.push(
          choice<Act>(moveChoice(order.id, parcel.id, target), 2),
        );
        acts.push(
          choice<Act>(moveChoice(order.id, parcel.id, target), 1),
        );
      }
      if (parcel.items.length >= 2 && targets[0]) {
        for (const item of parcel.items) {
          const partial = moveChoice(order.id, parcel.id, targets[0], [
            item.orderItemId,
          ]);
          acts.push(choice<Act>(partial, 2));
          acts.push(choice<Act>(partial, 1));
        }
      }
      const guards = [from, MISSING_LOCATION_ID, s.roles.foreignId];
      const guard = guards[(step + parcelIndex) % guards.length];
      if (guard) {
        acts.push(choice<Act>(moveChoice(order.id, parcel.id, guard), 1));
      }
      if (parcel.status === "PENDING") {
        const next = { op: "advance", orderId: order.id, parcelId: parcel.id, status: "PREPARED" } as const;
        acts.push(choice<Act>(next, 2));
        acts.push(choice<Act>({ ...next }, 1));
      } else if (parcel.status === "PREPARED") {
        const next = { op: "advance", orderId: order.id, parcelId: parcel.id, status: "SHIPPED" } as const;
        acts.push(choice<Act>(next, 2));
        acts.push(choice<Act>({ ...next }, 1));
      } else if (parcel.status === "SHIPPED") {
        const next = { op: "advance", orderId: order.id, parcelId: parcel.id, status: "DELIVERED" } as const;
        acts.push(choice<Act>(next, 1));
        acts.push(choice<Act>({ ...next }, 1));
      }
    }
  }
  return acts;
};

const shop = host<Trial, Act, Reply, Snap>({
  open: async (ctx) => {
    installStubs();
    const c = await ensureReady();
    const currentTrial = trialSequence;
    trialSequence += 1;
    const suffix = `${suffixOf(ctx.seed)}${lettersOf(currentTrial)}`;
    const scenario = scenarioOf(ctx.seed);
    const [nearRes, farRes, awayRes] = await Promise.all([
      c.locationsApi.locations.post({ name: `Near ${suffix}` }),
      c.locationsApi.locations.post({ name: `Far ${suffix}` }),
      c.locationsApi.locations.post({ name: `Away ${suffix}` }),
    ]);
    const { data: near, error: nearError } = nearRes;
    const { data: far, error: farError } = farRes;
    const { data: away, error: awayError } = awayRes;
    if (nearError || !near) {
      throw new Error(`near location: ${JSON.stringify(nearError)}`);
    }
    if (farError || !far) {
      throw new Error(`far location: ${JSON.stringify(farError)}`);
    }
    if (awayError || !away) {
      throw new Error(`away location: ${JSON.stringify(awayError)}`);
    }
    const { data: pool, error: poolError } = await c.poolsApi.post({
      name: `Pool ${suffix}`,
      locations: [near.id, far.id],
    });
    if (poolError || !pool) {
      throw new Error(`pool: ${JSON.stringify(poolError)}`);
    }
    const handle = `shop-${suffix}`;
    const { data: store, error: storeError } = await c.adminStores.stores.post({
      name: `Shop ${handle}`,
      handle,
      locales: [LOCALE],
      defaultLocale: LOCALE,
      currency: "EUR",
      prices: { shareWith: spiceWorldStoreId },
      stockPoolId: pool.id,
    });
    if (storeError || !store) {
      throw new Error(`store: ${JSON.stringify(storeError)}`);
    }
    const domain = `${handle}.example.com`;
    await serveDomains(testDb, store.id, { add: [domain] });

    const { keys, plans } = scenarioPlans(scenario);
    const locationIds: Record<"near" | "far" | "away" | "main", string> = {
      near: near.id,
      far: far.id,
      away: away.id,
      main: c.mainId,
    };
    const created = await Promise.all(
      keys.map(async (key) => {
        const plan = plans[key];
        if (!plan) {
          throw new Error(`missing plan for ${key}`);
        }
        const variant = await createTestVariant(testDb, {
          price: 1000,
          stock: plan.initial,
        });
        const transferAll = async (
          moves: StockPlan["moves"],
        ): Promise<void> => {
          const [move, ...rest] = moves;
          if (!move) {
            return;
          }
          const { error } = await c.inventoriesApi
            .inventories({ id: variant.inventoryId })
            .transfers.post({
              from: c.mainId,
              to: locationIds[move.to],
              quantity: move.quantity,
            });
          if (error) {
            throw new Error(`initial transfer: ${JSON.stringify(error)}`);
          }
          await transferAll(rest);
        };
        await transferAll(plan.moves);
        return { key, plan, variant };
      }),
    );
    const variants: Partial<Record<VariantKey, VariantInfo>> = {};
    for (const { key, plan, variant } of created) {
      variants[key] = {
        id: variant.id,
        inventoryId: variant.inventoryId,
        initialOnHand: plan.initial,
      };
    }

    return {
      scenario,
      mainId: c.mainId,
      nearId: near.id,
      farId: far.id,
      awayId: away.id,
      foreignId: c.foreignId,
      origin: originOf(domain),
      storeId: store.id,
      poolId: pool.id,
      variantKeys: keys,
      variants,
      orders: [],
    };
  },
  act: async (trial, a) => {
    const c = await ensureReady();
    if (a.op === "buy") {
      const { data, error, status } = await treaty(ordersRouter, {
        headers: {
          cookie: c.buyerCookies[a.buyer],
          [PUBLIC_ORIGIN_HEADER]: trial.origin,
        },
      }).orders.checkout.post({
        items: cartFor(trial, a.cart),
        shippingAddress,
        locale: LOCALE,
      });
      if (data?.order) {
        trial.orders.push({ id: data.order.id });
      }
      return { status: Number(status), code: problemCode(error) };
    }
    if (a.op === "pay") {
      const order = await testDb.db.query.order.findFirst({
        where: { id: a.orderId },
      });
      if (!order) {
        throw new Error(`order ${a.orderId} not found`);
      }
      const payload = JSON.stringify({
        id: `evt_${order.id}`,
        object: "event",
        type: "checkout.session.completed",
        data: {
          object: {
            mode: "payment",
            id: order.stripeSessionId,
            metadata: { orderId: order.id },
            payment_status: "paid",
            payment_intent: `pi_${order.id}`,
            amount_total: order.totalAmount,
          },
        },
      });
      const response = await authPlugin.auth.handler(
        new Request("http://localhost:3000/api/auth/stripe/webhook", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-forwarded-for": webhookIp(),
            "stripe-signature":
              await stripeClient.webhooks.generateTestHeaderStringAsync({
                payload,
                secret: Bun.env.STRIPE_WEBHOOK_SECRET as string,
              }),
          },
          body: payload,
        }),
      );
      return { status: response.status, code: null };
    }
    if (a.op === "cancel" || a.op === "refund") {
      const { error, status } = await c.ordersApi
        .orders({ id: a.orderId })
        .status.patch({
          status: a.op === "cancel" ? "CANCELLED" : "REFUNDED",
        });
      return { status: Number(status), code: problemCode(error) };
    }
    if (a.op === "move") {
      const body = a.items
        ? { locationId: a.locationId, items: a.items }
        : { locationId: a.locationId };
      const { data, error, status } = await c.ordersApi
        .orders({ id: a.orderId })
        .fulfillments({ fulfillmentId: a.parcelId })
        .move.post(body);
      const code = problemCode(error);
      const numericStatus = Number(status);
      return {
        status: numericStatus,
        code,
        missingOk: missingOkFor(code, missingOf(error)),
        moveReplacedOk:
          numericStatus !== 200 ||
          (data?.fulfillments ?? []).every(
            (parcel) => parcel.id !== a.parcelId,
          ),
      };
    }
    if (a.op === "advance") {
      const result =
        a.status === "SHIPPED"
          ? await c.ordersApi
              .orders({ id: a.orderId })
              .fulfillments({ fulfillmentId: a.parcelId })
              .patch({
                status: "SHIPPED",
                trackingNumber: `T-${a.parcelId.slice(0, 8)}`,
              })
          : a.status === "PREPARED"
            ? await c.ordersApi
                .orders({ id: a.orderId })
                .fulfillments({ fulfillmentId: a.parcelId })
                .patch({ status: "PREPARED" })
            : await c.ordersApi
                .orders({ id: a.orderId })
                .fulfillments({ fulfillmentId: a.parcelId })
                .patch({ status: "DELIVERED" });
      const numericStatus = Number(result.status);
      const parcel = result.data?.fulfillments.find(
        (entry) => entry.id === a.parcelId,
      );
      return {
        status: numericStatus,
        code: problemCode(result.error),
        advanceOk:
          numericStatus !== 200 ||
          (parcel?.status === a.status && result.data?.id === a.orderId),
      };
    }
    const variant = variantOf(trial, a.variant);
    const { error, status } = await c.inventoriesApi
      .inventories({ id: variant.inventoryId })
      .transfers.post({ from: a.from, to: a.to, quantity: a.quantity });
    return { status: Number(status), code: problemCode(error) };
  },
  observe: async (trial) => {
    const c = await ensureReady();
    const tracked = new Set([
      trial.nearId,
      trial.farId,
      trial.awayId,
      trial.mainId,
    ]);
    const [stocks, orders, drifts] = await Promise.all([
      Promise.all(
        trial.variantKeys.map(async (key): Promise<StockSnap> => {
          const variant = variantOf(trial, key);
          const [inventoryRes, levelsRes] = await Promise.all([
            c.inventoriesApi.inventories({ id: variant.inventoryId }).get(),
            c.inventoriesApi
              .inventories({ id: variant.inventoryId })
              .levels.get(),
          ]);
          return {
            key,
            inventoryId: variant.inventoryId,
            variantId: variant.id,
            initialOnHand: variant.initialOnHand,
            available: inventoryRes.data?.quantity ?? -1,
            reserved: inventoryRes.data?.reserved ?? -1,
            levels: (levelsRes.data ?? [])
              .filter((level) => tracked.has(level.locationId))
              .map(({ locationId, onHand, reserved }) => ({
                locationId,
                onHand,
                reserved,
              }))
              .toSorted((left, right) =>
                left.locationId.localeCompare(right.locationId),
              ),
          };
        }),
      ),
      Promise.all(
        trial.orders.map(async ({ id }): Promise<OrderSnap> => {
          const { data } = await c.ordersApi.orders({ id }).get();
          return {
            id,
            status: data?.status ?? "MISSING",
            shipping: data?.shipping ?? null,
            lines: (data?.items ?? []).map(
              ({ id: orderItemId, variantId, quantity }) => ({
                orderItemId,
                variantId: variantId ?? "",
                quantity,
              }),
            ),
            fulfillments: (data?.fulfillments ?? []).map(
              ({ id: parcelId, status, location, items }) => ({
                id: parcelId,
                status,
                locationId: location?.id ?? null,
                items: items.map(({ orderItemId, quantity }) => ({
                  orderItemId,
                  quantity,
                })),
              }),
            ),
          };
        }),
      ),
      driftsOf(),
    ]);
    orders.sort((left, right) => left.id.localeCompare(right.id));
    return {
      scenario: trial.scenario,
      roles: {
        mainId: trial.mainId,
        nearId: trial.nearId,
        farId: trial.farId,
        awayId: trial.awayId,
        foreignId: trial.foreignId,
      },
      stocks,
      orders,
      drifts,
    };
  },
  close: () => {},
});

const allowedMoveError = (status: number, code: string | null) => {
  if (status === 200) {
    return code === null;
  }
  if (status === 404) {
    return code === "FULFILLMENT_NOT_FOUND" || code === "ORDER_NOT_FOUND";
  }
  if (status === 409) {
    return (
      code === "ORDER_NOT_PAID" ||
      code === "FULFILLMENT_NOT_MOVABLE" ||
      code === "FULFILLMENT_ALREADY_THERE" ||
      code === "LOCATION_LACKS_STOCK"
    );
  }
  if (status === 422) {
    return code === "LOCATION_NOT_FOUND";
  }
  return false;
};

const replyOk = (action: Act, reply: Reply) => {
  const { status, code } = reply;
  if (action.op === "pay") {
    return status === 200 && code === null;
  }
  if (action.op === "buy") {
    return (
      (status === 201 && code === null) ||
      (status === 409 && code === "INSUFFICIENT_STOCK")
    );
  }
  if (action.op === "cancel") {
    return (
      (status === 200 && code === null) ||
      (status === 409 &&
        (code === "INVALID_STATUS_TRANSITION" ||
          code === "ORDER_REQUIRES_REFUND" ||
          code === "ORDER_ALREADY_PAID"))
    );
  }
  if (action.op === "refund") {
    return (
      (status === 200 && code === null) ||
      (status === 409 &&
        (code === "INVALID_STATUS_TRANSITION" ||
          code === "NO_PAYMENT_TO_REFUND" ||
          code === "REFUND_PENDING" ||
          code === "REFUND_FAILED"))
    );
  }
  if (action.op === "advance") {
    return (
      (status === 200 && code === null) ||
      (status === 404 && code === "FULFILLMENT_NOT_FOUND") ||
      (status === 409 &&
        (code === "ORDER_NOT_PAID" ||
          code === "INVALID_FULFILLMENT_TRANSITION"))
    );
  }
  if (action.op === "move") {
    return allowedMoveError(status, code);
  }
  return (
    (status === 200 && code === null) ||
    (status === 409 && code === "INSUFFICIENT_STOCK")
  );
};

const checkSnap = (s: Snap) => {
  const prefix = `s${s.scenario}`;
  const name = (suffix: string) => `${prefix}-${suffix}`;
  const roles = TRACKED_ROLES.map((role) => s.roles[`${role}Id` as const]);
  const tracked = new Set(roles);
  assert(tracked.size === 4, name("locations-distinct"), JSON.stringify(roles));
  assert(
    !tracked.has(s.roles.foreignId),
    name("foreign-location-separate"),
    s.roles.foreignId,
  );
  assert(
    Object.values(s.drifts).every((count) => count === 0),
    name("drifts-empty"),
    JSON.stringify(s.drifts),
  );

  const stockByVariantId = new Map(
    s.stocks.map((stock) => [stock.variantId, stock]),
  );
  const expected = new Map<
    VariantKey,
    { fulfilled: number; reserved: number; reservedAt: Map<string, number> }
  >();
  for (const stock of s.stocks) {
    expected.set(stock.key, {
      fulfilled: 0,
      reserved: 0,
      reservedAt: new Map(),
    });
  }

  const orderIds = new Set(s.orders.map((order) => order.id));
  assert(
    orderIds.size === s.orders.length,
    name("order-ids-unique"),
    JSON.stringify(s.orders.map((order) => order.id)),
  );

  for (const order of s.orders) {
    assert(
      order.status === "PENDING" ||
        order.status === "PAID" ||
        order.status === "CANCELLED" ||
        order.status === "REFUNDED",
      name("order-status-known"),
      `${order.id} ${order.status}`,
    );
    assert(
      order.fulfillments.length > 0,
      name("order-has-parcels"),
      order.id,
    );
    const lines = new Map<string, { variantId: string; quantity: number }>();
    for (const line of order.lines) {
      assert(
        line.quantity > 0,
        name("order-line-positive"),
        `${order.id} line ${line.orderItemId} quantity ${line.quantity}`,
      );
      assert(
        !lines.has(line.orderItemId),
        name("order-line-ids-unique"),
        `${order.id} line ${line.orderItemId}`,
      );
      assert(
        stockByVariantId.has(line.variantId),
        name("order-line-known-variant"),
        `${order.id} variant ${line.variantId}`,
      );
      lines.set(line.orderItemId, line);
    }
    assert(order.lines.length > 0, name("order-has-lines"), order.id);
    const held = new Map<string, number>();
    const parcelIds = new Set<string>();
    for (const parcel of order.fulfillments) {
      assert(
        !parcelIds.has(parcel.id),
        name("parcel-ids-unique"),
        `${order.id} parcel ${parcel.id}`,
      );
      parcelIds.add(parcel.id);
      assert(
        parcel.id.length > 0,
        name("parcel-id-present"),
        order.id,
      );
      assert(
        parcel.status === "PENDING" ||
          parcel.status === "PREPARED" ||
          parcel.status === "SHIPPED" ||
          parcel.status === "DELIVERED" ||
          parcel.status === "CANCELLED",
        name("parcel-status-known"),
        `${order.id} parcel ${parcel.id} ${parcel.status}`,
      );
      assert(
        parcel.locationId !== null && tracked.has(parcel.locationId),
        name("parcel-location-tracked"),
        `${order.id} parcel ${parcel.id} ${String(parcel.locationId)}`,
      );
      if (order.status === "PENDING") {
        assert(
          parcel.status === "PENDING",
          name("pending-order-parcel-pending"),
          `${order.id} parcel ${parcel.id} ${parcel.status}`,
        );
      } else if (order.status === "PAID") {
        assert(
          parcel.status !== "CANCELLED",
          name("paid-order-parcel-active"),
          `${order.id} parcel ${parcel.id} ${parcel.status}`,
        );
      } else if (order.status === "CANCELLED") {
        assert(
          parcel.status === "CANCELLED",
          name("cancelled-order-parcel-cancelled"),
          `${order.id} parcel ${parcel.id} ${parcel.status}`,
        );
      } else {
        assert(
          parcel.status === "SHIPPED" ||
            parcel.status === "DELIVERED" ||
            parcel.status === "CANCELLED",
          name("refunded-order-parcel-state"),
          `${order.id} parcel ${parcel.id} ${parcel.status}`,
        );
      }
      assert(
        parcel.items.length > 0,
        name("parcel-has-items"),
        `${order.id} parcel ${parcel.id}`,
      );
      for (const item of parcel.items) {
        const line = lines.get(item.orderItemId);
        assert(
          line !== undefined,
          name("parcel-item-known-line"),
          `${order.id} parcel ${parcel.id} item ${item.orderItemId}`,
        );
        assert(
          item.quantity !== null && item.quantity > 0,
          name("parcel-item-positive"),
          `${order.id} parcel ${parcel.id} item ${item.orderItemId} ${String(item.quantity)}`,
        );
        const quantity = item.quantity ?? 0;
        held.set(item.orderItemId, (held.get(item.orderItemId) ?? 0) + quantity);
        if (!line) {
          continue;
        }
        if (!parcel.locationId) {
          continue;
        }
        const stock = stockByVariantId.get(line.variantId);
        const bucket = stock ? expected.get(stock.key) : undefined;
        if (!bucket) {
          continue;
        }
        if (parcel.status === "PENDING") {
          bucket.reserved += quantity;
          bucket.reservedAt.set(
            parcel.locationId,
            (bucket.reservedAt.get(parcel.locationId) ?? 0) + quantity,
          );
        }
        if (
          parcel.status === "PREPARED" ||
          parcel.status === "SHIPPED" ||
          parcel.status === "DELIVERED"
        ) {
          bucket.fulfilled += quantity;
        }
      }
    }
    for (const [orderItemId, line] of lines) {
      assert(
        (held.get(orderItemId) ?? 0) === line.quantity,
        name("parcel-items-match-line"),
        `${order.id} line ${orderItemId}: parcels ${held.get(orderItemId) ?? 0}, line ${line.quantity}`,
      );
    }
    if (order.status === "PAID") {
      let least: string | null = null;
      for (const parcel of order.fulfillments) {
        if (!(parcel.status in PROGRESS)) {
          continue;
        }
        const current = PROGRESS[parcel.status] ?? 99;
        const best = least ? (PROGRESS[least] ?? 99) : 100;
        if (current < best) {
          least = parcel.status;
        }
      }
      assert(
        order.shipping === least,
        name("order-shipping-exact"),
        `${order.id} shipping ${String(order.shipping)}, expected ${String(least)}`,
      );
    } else {
      assert(
        order.shipping === null,
        name("closed-order-shipping-null"),
        `${order.id} ${order.status} shipping ${String(order.shipping)}`,
      );
    }
  }

  for (const stock of s.stocks) {
    const bucket = expected.get(stock.key);
    assert(bucket !== undefined, name("stock-tracked"), stock.key);
    const expectedOnHand = stock.initialOnHand - (bucket?.fulfilled ?? 0);
    const expectedReserved = bucket?.reserved ?? 0;
    assert(
      expectedOnHand >= 0,
      name("on-hand-not-negative"),
      `${stock.key} expected on hand ${expectedOnHand}`,
    );
    assert(
      expectedReserved >= 0 && expectedReserved <= expectedOnHand,
      name("reserved-within-on-hand"),
      `${stock.key} reserved ${expectedReserved}, on hand ${expectedOnHand}`,
    );
    assert(
      stock.reserved === expectedReserved,
      name("stock-reserved-exact"),
      `${stock.key} reserved ${stock.reserved}, expected ${expectedReserved}`,
    );
    assert(
      stock.available === expectedOnHand - expectedReserved,
      name("stock-available-exact"),
      `${stock.key} available ${stock.available}, expected ${expectedOnHand - expectedReserved}`,
    );
    assert(
      stock.levels.length === 4,
      name("levels-cover-tracked"),
      `${stock.key} levels ${JSON.stringify(stock.levels)}`,
    );
    const levelLocations = new Set(
      stock.levels.map((level) => level.locationId),
    );
    assert(
      levelLocations.size === 4 &&
        roles.every((locationId) => levelLocations.has(locationId)),
      name("levels-tracked-exact"),
      `${stock.key} levels ${JSON.stringify([...levelLocations])}`,
    );
    let levelOnHand = 0;
    let levelReserved = 0;
    for (const level of stock.levels) {
      assert(
        level.onHand >= 0,
        name("level-on-hand-non-negative"),
        `${stock.key} ${level.locationId} onHand ${level.onHand}`,
      );
      assert(
        level.reserved >= 0,
        name("level-reserved-non-negative"),
        `${stock.key} ${level.locationId} reserved ${level.reserved}`,
      );
      assert(
        level.reserved <= level.onHand,
        name("level-reserved-within-on-hand"),
        `${stock.key} ${level.locationId} onHand ${level.onHand} reserved ${level.reserved}`,
      );
      const expectedAt = bucket?.reservedAt.get(level.locationId) ?? 0;
      assert(
        level.reserved === expectedAt,
        name("level-reserved-exact"),
        `${stock.key} ${level.locationId} reserved ${level.reserved}, expected ${expectedAt}`,
      );
      levelOnHand += level.onHand;
      levelReserved += level.reserved;
    }
    assert(
      levelOnHand === expectedOnHand,
      name("level-on-hand-sum-exact"),
      `${stock.key} levels on hand ${levelOnHand}, expected ${expectedOnHand}`,
    );
    assert(
      levelReserved === expectedReserved,
      name("level-reserved-sum-exact"),
      `${stock.key} levels reserved ${levelReserved}, expected ${expectedReserved}`,
    );
  }
};

export default test<Act, {}, { shop: typeof shop }>({
  id: "parcel-move-races",
  maxSteps: 16,
  concurrency: 2,
  hosts: { shop },
  cover: { s0: 0, s1: 0, s2: 0 },
  state: () => ({}),
  choices(w): Choice<Act>[] {
    const s = w.snapshots.shop;
    return choicesFor(s, w.step);
  },
  act(w, a) {
    w.hosts.shop.send(a);
  },
  reply(_w, sent, raw) {
    const action = sent.action as Act;
    const reply = raw as Reply;
    assert(
      replyOk(action, reply),
      `reply-${action.op}`,
      `${action.op} returned ${reply.status} ${String(reply.code)}`,
    );
    if (action.op === "move") {
      if (reply.code === "LOCATION_LACKS_STOCK") {
        assert(
          reply.missingOk === true,
          "reply-missing-shape",
          "missing list is empty or malformed",
        );
      }
      if (reply.status === 200) {
        assert(
          reply.moveReplacedOk === true,
          "reply-move-new-ids",
          `move kept parcel ${action.parcelId}`,
        );
      }
    }
    if (action.op === "advance" && reply.status === 200) {
      assert(
        reply.advanceOk === true,
        "reply-advance-parcel",
        `advance returned no parcel ${action.parcelId} at ${action.status}`,
      );
    }
  },
  check(w) {
    const s = w.snapshots.shop;
    w.collect(`s${s.scenario}`);
    checkSnap(s);
  },
});
