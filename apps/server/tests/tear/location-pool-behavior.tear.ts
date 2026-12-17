import type { Choice } from "@anomaly/tear/mbt";

import { testDb } from "../tear/harness";
import { installStubs } from "../tear/stubs";

const mbt = await import("@anomaly/tear/mbt");
const { choice, host, test } = mbt;
const assert: typeof mbt.assert = mbt.assert;

const INITIAL_STOCK = 4;
const LOW_STOCK_AT = 1;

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

const load = async () => {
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
  const helper = await import("../utils/helper");
  const { serveDomains } = await import("../utils/stores");
  const drift = await import("../utils/drift");
  const { spiceWorldStoreId } = await import("../tear/harness");
  await helper.mockStripe();
  return {
    authPlugin,
    inventoryRouter,
    locationRouter,
    ordersRouter,
    originOf,
    PUBLIC_ORIGIN_HEADER,
    serveDomains,
    spiceWorldStoreId,
    stockPoolRouter,
    storeRouter,
    stripeClient,
    treaty,
    ...helper,
    allocationDrift: drift.allocationDrift,
    bundleStockDrift: drift.bundleStockDrift,
    levelDrift: drift.levelDrift,
    listingDrift: drift.listingDrift,
    reservedDrift: drift.reservedDrift,
  };
};

const driftsWith = async (modules: Awaited<ReturnType<typeof load>>) => {
  const [level, reserved, allocation, listing, bundleStock] = await Promise.all(
    [
      modules.levelDrift(testDb),
      modules.reservedDrift(testDb),
      modules.allocationDrift(testDb),
      modules.listingDrift(testDb),
      modules.bundleStockDrift(testDb),
    ],
  );
  return { level, reserved, allocation, listing, bundleStock };
};

async function ready() {
  const modules = await load();
  const headers = { cookie: await modules.createSessionCookie(testDb) };
  const [first, second] = await Promise.all([
    modules.createSession(testDb, "customer"),
    modules.createSession(testDb, "customer"),
  ]);
  return {
    ...modules,
    headers,
    buyerCookies: [first.cookie, second.cookie] as [string, string],
    inventoriesApi: modules.treaty(modules.inventoryRouter, { headers }),
    locationsApi: modules.treaty(modules.locationRouter, { headers }),
    poolsApi: modules.treaty(modules.stockPoolRouter, { headers })[
      "stock-pools"
    ],
    ordersApi: modules.treaty(modules.ordersRouter, { headers }),
    adminStores: modules.treaty(modules.storeRouter, { headers }),
    visitor: modules.treaty(modules.storeRouter),
    drifts: () => driftsWith(modules),
  };
}

let readyPromise: ReturnType<typeof ready> | undefined;
const ensureReady = () => {
  readyPromise ??= ready();
  return readyPromise;
};

type Act =
  | { op: "buy"; buyer: 0 | 1; quantity: number }
  | { op: "pay"; orderId: string }
  | { op: "cancel"; orderId: string }
  | { op: "fulfil"; orderId: string }
  | { op: "patchPool"; poolId: string; locations: string[] }
  | { op: "moveStore"; stockPoolId: string }
  | { op: "transfer"; from: string; to: string; quantity: number }
  | { op: "adjust"; locationId: string; delta: number }
  | { op: "count"; locationId: string; count: number }
  | { op: "createLocation"; tag: number }
  | { op: "renameLocation"; locationId: string; tag: number }
  | { op: "deleteLocation"; locationId: string };

interface Trial {
  aId: string;
  bId: string;
  cId: string;
  inventoryId: string;
  locationIds: string[];
  mainId: string;
  orders: { id: string }[];
  origin: string;
  poolXId: string;
  poolYId: string;
  productId: string;
  scenario: 0 | 1 | 2;
  storeId: string;
  suffix: string;
  variantId: string;
}

interface Reply {
  code: string | null;
  status: number;
}

interface ParcelSnap {
  id: string;
  locationId: string | null;
  quantity: number;
  status: string;
}

interface OrderSnap {
  id: string;
  parcels: ParcelSnap[];
  quantity: number;
  status: string;
}

interface Snap {
  drifts: {
    level: string[];
    reserved: string[];
    allocation: string[];
    listing: string[];
    bundleStock: string[];
  };
  inventory: { available: number; reserved: number };
  levels: { locationId: string; onHand: number; reserved: number }[];
  locations: { id: string; name: string; pools: string[] }[];
  orders: OrderSnap[];
  pools: { id: string; locations: string[]; stores: string[] }[];
  roles: {
    mainId: string;
    aId: string;
    bId: string;
    cId: string;
    poolXId: string;
    poolYId: string;
  };
  scenario: 0 | 1 | 2;
  storefront: { stockState: string };
  storeId: string;
  storePoolId: string;
}

const shop = host<Trial, Act, Reply, Snap>({
  open: async (ctx) => {
    installStubs();
    const c = await ensureReady();
    const currentTrial = trialSequence;
    trialSequence += 1;
    const suffix = `${suffixOf(ctx.seed)}${lettersOf(currentTrial)}`;
    const scenario = scenarioOf(ctx.seed);

    const { data: startLocations, error: startError } =
      await c.locationsApi.locations.get();
    if (startError || !startLocations?.[0]) {
      throw new Error(`initial locations: ${JSON.stringify(startError)}`);
    }
    const main = startLocations[0];

    const [aRes, bRes, cRes] = await Promise.all([
      c.locationsApi.locations.post({ name: `Loc a ${suffix}` }),
      c.locationsApi.locations.post({ name: `Loc b ${suffix}` }),
      c.locationsApi.locations.post({ name: `Loc c ${suffix}` }),
    ]);
    const { data: a, error: aError } = aRes;
    const { data: b, error: bError } = bRes;
    const { data: cLoc, error: cError } = cRes;
    if (aError || !a) {
      throw new Error(`location a: ${JSON.stringify(aError)}`);
    }
    if (bError || !b) {
      throw new Error(`location b: ${JSON.stringify(bError)}`);
    }
    if (cError || !cLoc) {
      throw new Error(`location c: ${JSON.stringify(cError)}`);
    }

    const variant = await c.createTestVariant(testDb, {
      price: 1000,
      stock: INITIAL_STOCK,
      lowStockAt: LOW_STOCK_AT,
    });

    const transfer = async (to: string, quantity: number) => {
      const { error } = await c.inventoriesApi
        .inventories({ id: variant.inventoryId })
        .transfers.post({ from: main.id, to, quantity });
      if (error) {
        throw new Error(`initial transfer: ${JSON.stringify(error)}`);
      }
    };
    if (scenario === 1) {
      await transfer(a.id, 1);
      await transfer(b.id, 1);
    } else {
      await transfer(a.id, 2);
      await transfer(b.id, 1);
    }

    const poolXLocations =
      scenario === 1 ? [main.id, a.id, b.id] : [a.id, b.id];
    const [poolXRes, poolYRes] = await Promise.all([
      c.poolsApi.post({
        name: `Pool x ${suffix}`,
        locations: poolXLocations,
      }),
      c.poolsApi.post({
        name: `Pool y ${suffix}`,
        locations: [cLoc.id],
      }),
    ]);
    const { data: poolX, error: poolXError } = poolXRes;
    const { data: poolY, error: poolYError } = poolYRes;
    if (poolXError || !poolX) {
      throw new Error(`pool x: ${JSON.stringify(poolXError)}`);
    }
    if (poolYError || !poolY) {
      throw new Error(`pool y: ${JSON.stringify(poolYError)}`);
    }

    const handle = `shop-${suffix}`;
    const { data: store, error: storeError } =
      await c.adminStores.stores.post({
        name: `Shop ${handle}`,
        handle,
        locales: [c.LOCALE],
        defaultLocale: c.LOCALE,
        currency: "EUR",
        prices: { shareWith: c.spiceWorldStoreId },
        stockPoolId: poolX.id,
      });
    if (storeError || !store) {
      throw new Error(`store: ${JSON.stringify(storeError)}`);
    }
    const domain = `${handle}.example.com`;
    await c.serveDomains(testDb, store.id, { add: [domain] });

    return {
      scenario,
      suffix,
      mainId: main.id,
      aId: a.id,
      bId: b.id,
      cId: cLoc.id,
      locationIds: [main.id, a.id, b.id, cLoc.id],
      poolXId: poolX.id,
      poolYId: poolY.id,
      storeId: store.id,
      origin: c.originOf(domain),
      inventoryId: variant.inventoryId,
      variantId: variant.id,
      productId: variant.productId,
      orders: [],
    };
  },
  act: async (trial, a) => {
    const c = await ensureReady();
    if (a.op === "buy") {
      const { data, error, status } = await c.treaty(c.ordersRouter, {
        headers: {
          cookie: c.buyerCookies[a.buyer],
          [c.PUBLIC_ORIGIN_HEADER]: trial.origin,
        },
      }).orders.checkout.post({
        items: [{ variantId: trial.variantId, quantity: a.quantity }],
        shippingAddress: c.shippingAddress,
        locale: c.LOCALE,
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
      const response = await c.authPlugin.auth.handler(
        new Request("http://localhost:3000/api/auth/stripe/webhook", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-forwarded-for": webhookIp(),
            "stripe-signature":
              await c.stripeClient.webhooks.generateTestHeaderStringAsync({
                payload,
                secret: Bun.env.STRIPE_WEBHOOK_SECRET as string,
              }),
          },
          body: payload,
        }),
      );
      return { status: response.status, code: null };
    }
    if (a.op === "cancel") {
      const { error, status } = await c.ordersApi
        .orders({ id: a.orderId })
        .status.patch({ status: "CANCELLED" });
      return { status: Number(status), code: problemCode(error) };
    }
    if (a.op === "fulfil") {
      const read = await c.ordersApi.orders({ id: a.orderId }).get();
      if (read.error || !read.data) {
        return { status: Number(read.status), code: problemCode(read.error) };
      }
      const order = read.data;
      const advance = async (
        fulfillmentId: string,
        body:
          | { status: "PREPARED" }
          | { status: "SHIPPED"; trackingNumber: string }
          | { status: "DELIVERED" },
      ): Promise<Reply | null> => {
        const { error, status } = await c.ordersApi
          .orders({ id: a.orderId })
          .fulfillments({ fulfillmentId })
          .patch(body);
        return status === 200
          ? null
          : { status: Number(status), code: problemCode(error) };
      };
      const advanceFrom = async (index: number): Promise<Reply | null> => {
        const parcel = order.fulfillments[index];
        if (!parcel) {
          return null;
        }
        if (parcel.status === "CANCELLED" || parcel.status === "DELIVERED") {
          return await advanceFrom(index + 1);
        }
        if (parcel.status === "PENDING") {
          const refused = await advance(parcel.id, { status: "PREPARED" });
          if (refused) {
            return refused;
          }
        }
        if (parcel.status === "PENDING" || parcel.status === "PREPARED") {
          const refused = await advance(parcel.id, {
            status: "SHIPPED",
            trackingNumber: `TRACK-${parcel.id}`,
          });
          if (refused) {
            return refused;
          }
        }
        const refused = await advance(parcel.id, { status: "DELIVERED" });
        if (refused) {
          return refused;
        }
        return await advanceFrom(index + 1);
      };
      const refused = await advanceFrom(0);
      return refused ?? { status: 200, code: null };
    }
    if (a.op === "patchPool") {
      const { error, status } = await c.poolsApi({ stockPoolId: a.poolId }).patch(
        { locations: a.locations },
      );
      return { status: Number(status), code: problemCode(error) };
    }
    if (a.op === "moveStore") {
      const { error, status } = await c.adminStores
        .stores({ storeId: trial.storeId })
        .patch({ stockPoolId: a.stockPoolId });
      return { status: Number(status), code: problemCode(error) };
    }
    if (a.op === "transfer") {
      const { error, status } = await c.inventoriesApi
        .inventories({ id: trial.inventoryId })
        .transfers.post({ from: a.from, to: a.to, quantity: a.quantity });
      return { status: Number(status), code: problemCode(error) };
    }
    if (a.op === "adjust") {
      const { error, status } = await c.inventoriesApi
        .inventories({ id: trial.inventoryId })
        .patch({ adjust: a.delta, locationId: a.locationId });
      return { status: Number(status), code: problemCode(error) };
    }
    if (a.op === "count") {
      const { error, status } = await c.inventoriesApi
        .inventories({ id: trial.inventoryId })
        .patch({ count: a.count, locationId: a.locationId });
      return { status: Number(status), code: problemCode(error) };
    }
    if (a.op === "createLocation") {
      const { data, error, status } = await c.locationsApi.locations.post({
        name: `New ${trial.suffix} n${a.tag}`,
      });
      if (data) {
        trial.locationIds.push(data.id);
      }
      return { status: Number(status), code: problemCode(error) };
    }
    if (a.op === "renameLocation") {
      const { error, status } = await c.locationsApi
        .locations({ locationId: a.locationId })
        .patch({ name: `Ren ${a.locationId} ${trial.suffix} t${a.tag}` });
      return { status: Number(status), code: problemCode(error) };
    }
    const { error, status } = await c.locationsApi
      .locations({ locationId: a.locationId })
      .delete();
    return { status: Number(status), code: problemCode(error) };
  },
  observe: async (trial) => {
    const c = await ensureReady();
    const [
      locationsRes,
      poolsRes,
      storeRes,
      inventoryRes,
      levelsRes,
      frontRes,
      driftResult,
      ...orderResults
    ] = await Promise.all([
      c.locationsApi.locations.get(),
      c.poolsApi.get(),
      c.adminStores.stores({ storeId: trial.storeId }).get(),
      c.inventoriesApi.inventories({ id: trial.inventoryId }).get(),
      c.inventoriesApi.inventories({ id: trial.inventoryId }).levels.get(),
      c.visitor
        .stores({ storeId: trial.storeId })
        .products({ id: trial.productId })
        .get({ query: { locale: c.LOCALE } }),
      c.drifts(),
      ...trial.orders.map(({ id }) => c.ordersApi.orders({ id }).get()),
    ]);
    const tracked = new Set(trial.locationIds);
    const locationById = new Map(
      (locationsRes.error ? [] : (locationsRes.data ?? []))
        .filter(({ id }) => tracked.has(id))
        .map(({ id, name, pools: locPools }) => [
          id,
          { id, name, pools: [...locPools] },
        ]),
    );
    const locationsSnapshot = trial.locationIds.flatMap((id) => {
      const found = locationById.get(id);
      return found ? [found] : [];
    });
    const poolById = new Map(
      (poolsRes.error ? [] : (poolsRes.data ?? []))
        .filter(({ id }) => id === trial.poolXId || id === trial.poolYId)
        .map(({ id, locations: poolLocations, stores: poolStores }) => [
          id,
          {
            id,
            locations: [...poolLocations],
            stores: [...poolStores],
          },
        ]),
    );
    const poolsSnapshot = [trial.poolXId, trial.poolYId].flatMap((id) => {
      const found = poolById.get(id);
      return found ? [found] : [];
    });
    const levelById = new Map(
      (levelsRes.error ? [] : (levelsRes.data ?? []))
        .filter(({ locationId }) => tracked.has(locationId))
        .map(({ locationId, onHand, reserved }) => [
          locationId,
          { locationId, onHand, reserved },
        ]),
    );
    const levels = trial.locationIds.flatMap((id) => {
      const found = levelById.get(id);
      return found ? [found] : [];
    });
    const orders = orderResults.map((result, index): OrderSnap => {
      const id = trial.orders[index]?.id ?? "MISSING";
      if (result.error || !result.data) {
        return { id, status: "MISSING", quantity: 0, parcels: [] };
      }
      const { status, items, fulfillments } = result.data;
      return {
        id,
        status,
        quantity: items.reduce((sum, item) => sum + item.quantity, 0),
        parcels: fulfillments.map((parcel) => ({
          id: parcel.id,
          status: parcel.status,
          locationId: parcel.location?.id ?? null,
          quantity: parcel.items.reduce(
            (sum, item) => sum + (item.quantity ?? 0),
            0,
          ),
        })),
      };
    });
    return {
      scenario: trial.scenario,
      roles: {
        mainId: trial.mainId,
        aId: trial.aId,
        bId: trial.bId,
        cId: trial.cId,
        poolXId: trial.poolXId,
        poolYId: trial.poolYId,
      },
      storeId: trial.storeId,
      locations: locationsSnapshot,
      pools: poolsSnapshot,
      storePoolId:
        storeRes.error || !storeRes.data
          ? "MISSING"
          : storeRes.data.stockPoolId,
      inventory: {
        available:
          inventoryRes.error || !inventoryRes.data
            ? -1
            : inventoryRes.data.quantity,
        reserved:
          inventoryRes.error || !inventoryRes.data
            ? -1
            : inventoryRes.data.reserved,
      },
      levels,
      storefront: {
        stockState:
          frontRes.error || !frontRes.data
            ? "MISSING"
            : frontRes.data.stockState,
      },
      orders,
      drifts: driftResult,
    };
  },
  close: () => {},
});

const levelAt = (s: Snap, locationId: string) =>
  s.levels.find((level) => level.locationId === locationId);

const freeAt = (s: Snap, locationId: string) => {
  const level = levelAt(s, locationId);
  return level ? level.onHand - level.reserved : 0;
};

const aliveIds = (s: Snap) => s.locations.map(({ id }) => id);

const poolAvail = (s: Snap) => {
  const pool = s.pools.find(({ id }) => id === s.storePoolId);
  return (pool?.locations ?? []).reduce(
    (sum, id) => sum + freeAt(s, id),
    0,
  );
};

const nextInRing = (
  ids: readonly string[],
  from: string,
  delta: 1 | -1,
) => {
  const index = ids.indexOf(from);
  if (index < 0 || ids.length < 2) {
    return;
  }
  return ids[(index + delta + ids.length) % ids.length];
};

const pushOrderChoices = (s: Snap, acts: Choice<Act>[]) => {
  for (const order of s.orders) {
    if (order.status === "PENDING") {
      acts.push(choice<Act>({ op: "pay", orderId: order.id }, 2));
      acts.push(choice<Act>({ op: "cancel", orderId: order.id }, 1));
    } else if (
      order.status === "PAID" &&
      order.parcels.some(
        ({ status }) => status !== "DELIVERED" && status !== "CANCELLED",
      )
    ) {
      acts.push(choice<Act>({ op: "fulfil", orderId: order.id }, 2));
    }
  }
};

const pushBuyChoices = (s: Snap, acts: Choice<Act>[]) => {
  const available = poolAvail(s);
  if (available >= 1) {
    acts.push(choice<Act>({ op: "buy", buyer: 0, quantity: 1 }, 3));
    acts.push(choice<Act>({ op: "buy", buyer: 1, quantity: 1 }, 3));
  }
  if (available >= 2) {
    acts.push(choice<Act>({ op: "buy", buyer: 0, quantity: 2 }, 1));
    acts.push(choice<Act>({ op: "buy", buyer: 1, quantity: 2 }, 1));
  }
};

const pushTransferChoices = (s: Snap, acts: Choice<Act>[]) => {
  const ids = aliveIds(s);
  for (const from of ids) {
    if (freeAt(s, from) > 0) {
      const next = nextInRing(ids, from, 1);
      const previous = nextInRing(ids, from, -1);
      if (next) {
        acts.push(choice<Act>({ op: "transfer", from, to: next, quantity: 1 }, 1));
      }
      if (previous && previous !== next) {
        acts.push(
          choice<Act>({ op: "transfer", from, to: previous, quantity: 1 }, 1),
        );
      }
    }
  }
};

const choicesS0 = (s: Snap): Choice<Act>[] => {
  const acts: Choice<Act>[] = [];
  pushBuyChoices(s, acts);
  const cycle = [
    [s.roles.aId, s.roles.bId],
    [s.roles.bId],
    [s.roles.bId, s.roles.aId],
    [s.roles.aId],
  ];
  const current =
    s.pools.find(({ id }) => id === s.roles.poolXId)?.locations ?? [];
  const key = current.join(",");
  const index = cycle.findIndex((candidate) => candidate.join(",") === key);
  const nextPool =
    cycle[(index + 1 + cycle.length) % cycle.length] ?? cycle[0] ?? [];
  acts.push(
    choice<Act>(
      { op: "patchPool", poolId: s.roles.poolXId, locations: [...nextPool] },
      2,
    ),
  );
  const nextStorePool =
    s.storePoolId === s.roles.poolXId ? s.roles.poolYId : s.roles.poolXId;
  acts.push(choice<Act>({ op: "moveStore", stockPoolId: nextStorePool }, 2));
  pushTransferChoices(s, acts);
  pushOrderChoices(s, acts);
  return acts;
};

const choicesS1 = (s: Snap, step: number): Choice<Act>[] => {
  const acts: Choice<Act>[] = [];
  pushBuyChoices(s, acts);
  const alive = aliveIds(s);
  const poolX =
    s.pools.find(({ id }) => id === s.roles.poolXId)?.locations ?? [];
  let nextX: string[];
  if (poolX.length >= 2) {
    nextX =
      step % 2 === 0 ? [...poolX.slice(1), poolX[0] as string] : poolX.slice(1);
  } else {
    const extra = alive.find((id) => !poolX.includes(id));
    nextX = extra ? [...poolX, extra] : [...poolX];
  }
  if (!nextX.length) {
    nextX = [s.roles.mainId];
  }
  acts.push(
    choice<Act>(
      { op: "patchPool", poolId: s.roles.poolXId, locations: nextX },
      2,
    ),
  );
  const poolY =
    s.pools.find(({ id }) => id === s.roles.poolYId)?.locations ?? [];
  const currentY = poolY[0];
  const yIndex = currentY ? alive.indexOf(currentY) : -1;
  const nextY =
    alive.length > 0
      ? (alive[(yIndex + 1 + alive.length) % alive.length] ?? s.roles.mainId)
      : s.roles.mainId;
  acts.push(
    choice<Act>(
      { op: "patchPool", poolId: s.roles.poolYId, locations: [nextY] },
      1,
    ),
  );
  const nextStorePool =
    s.storePoolId === s.roles.poolXId ? s.roles.poolYId : s.roles.poolXId;
  acts.push(choice<Act>({ op: "moveStore", stockPoolId: nextStorePool }, 1));
  pushTransferChoices(s, acts);
  const nonMain = alive.filter((id) => id !== s.roles.mainId);
  if (nonMain.length > 0) {
    const renameTarget = nonMain[step % nonMain.length] as string;
    acts.push(
      choice<Act>(
        { op: "renameLocation", locationId: renameTarget, tag: step },
        1,
      ),
    );
  }
  if (s.locations.length < 6) {
    acts.push(choice<Act>({ op: "createLocation", tag: step }, 1));
  }
  for (const id of alive) {
    if (id !== s.roles.mainId) {
      acts.push(choice<Act>({ op: "deleteLocation", locationId: id }, 1));
    }
  }
  pushOrderChoices(s, acts);
  return acts;
};

const choicesS2 = (s: Snap, step: number): Choice<Act>[] => {
  const acts: Choice<Act>[] = [];
  pushBuyChoices(s, acts);
  pushTransferChoices(s, acts);
  const alive = aliveIds(s);
  if (alive.length > 0) {
    const picked = alive[step % alive.length] as string;
    const level = levelAt(s, picked);
    acts.push(choice<Act>({ op: "adjust", locationId: picked, delta: 1 }, 1));
    if (freeAt(s, picked) > 0) {
      acts.push(
        choice<Act>({ op: "adjust", locationId: picked, delta: -1 }, 1),
      );
    }
    const reserved = level?.reserved ?? 0;
    const count = freeAt(s, picked) > 0 ? reserved : reserved + 2;
    acts.push(choice<Act>({ op: "count", locationId: picked, count }, 1));
  }
  pushOrderChoices(s, acts);
  return acts;
};

const checkSnap = (s: Snap) => {
  const prefix = `s${s.scenario}`;
  const name = (suffix: string) => `${prefix}-${suffix}`;
  const locationIds = s.locations.map(({ id }) => id);
  const locationSet = new Set(locationIds);
  assert(
    s.locations.length > 0,
    name("locations-exist"),
    JSON.stringify(s.locations),
  );
  assert(
    locationSet.size === s.locations.length,
    name("location-ids-unique"),
    JSON.stringify(locationIds),
  );
  assert(
    new Set(s.locations.map(({ name: label }) => label)).size ===
      s.locations.length,
    name("location-names-unique"),
    JSON.stringify(s.locations.map(({ name: label }) => label)),
  );
  assert(
    locationSet.has(s.roles.mainId),
    name("main-location-alive"),
    `${s.roles.mainId} missing from ${JSON.stringify(locationIds)}`,
  );

  const poolIds = new Set(s.pools.map(({ id }) => id));
  assert(
    poolIds.size === s.pools.length,
    name("pool-ids-unique"),
    JSON.stringify(s.pools.map(({ id }) => id)),
  );
  assert(
    poolIds.has(s.roles.poolXId) && poolIds.has(s.roles.poolYId),
    name("fixture-pools-alive"),
    JSON.stringify([...poolIds]),
  );
  assert(poolIds.has(s.storePoolId), name("store-pool-alive"), s.storePoolId);
  assert(
    s.pools.every(({ locations }) => locations.length > 0),
    name("pools-nonempty"),
    JSON.stringify(s.pools),
  );
  assert(
    s.pools.every(({ locations }) =>
      locations.every((id) => locationSet.has(id)),
    ),
    name("pool-locations-alive"),
    JSON.stringify(s.pools),
  );
  assert(
    s.pools.every(
      ({ locations }) => new Set(locations).size === locations.length,
    ),
    name("pool-locations-unique"),
    JSON.stringify(s.pools),
  );
  const storePool = s.pools.find(({ id }) => id === s.storePoolId);
  assert(
    Boolean(storePool?.stores.includes(s.storeId)),
    name("store-listed-in-its-pool"),
    `store ${s.storeId}, pool ${s.storePoolId}, stores ${JSON.stringify(storePool?.stores)}`,
  );

  const levelIds = new Set(s.levels.map(({ locationId }) => locationId));
  assert(
    levelIds.size === s.levels.length,
    name("level-locations-unique"),
    JSON.stringify(s.levels),
  );
  assert(
    levelIds.size === locationSet.size &&
      locationIds.every((id) => levelIds.has(id)),
    name("levels-cover-every-location"),
    `levels ${JSON.stringify([...levelIds])}, locations ${JSON.stringify(locationIds)}`,
  );
  assert(
    s.levels.every(({ onHand }) => onHand >= 0),
    name("level-onhand-non-negative"),
    JSON.stringify(s.levels),
  );
  assert(
    s.levels.every(({ reserved }) => reserved >= 0),
    name("level-reserved-non-negative"),
    JSON.stringify(s.levels),
  );
  assert(
    s.levels.every(({ onHand, reserved }) => onHand >= reserved),
    name("level-reserved-within-onhand"),
    JSON.stringify(s.levels),
  );

  const totalOnHand = s.levels.reduce((sum, { onHand }) => sum + onHand, 0);
  const totalReserved = s.levels.reduce(
    (sum, { reserved }) => sum + reserved,
    0,
  );
  assert(
    s.inventory.available >= 0,
    name("inventory-available-non-negative"),
    `available ${s.inventory.available}`,
  );
  assert(
    s.inventory.reserved >= 0,
    name("inventory-reserved-non-negative"),
    `reserved ${s.inventory.reserved}`,
  );
  assert(
    s.inventory.reserved === totalReserved,
    name("inventory-reserved-matches-levels"),
    `inventory reserved ${s.inventory.reserved}, levels ${totalReserved}`,
  );
  assert(
    s.inventory.available + s.inventory.reserved === totalOnHand,
    name("inventory-onhand-matches-levels"),
    `inventory ${s.inventory.available}+${s.inventory.reserved}, levels ${totalOnHand}`,
  );

  const allowedStatuses = new Set(["PENDING", "PAID", "CANCELLED"]);
  const parcelStatuses = new Set([
    "PENDING",
    "PREPARED",
    "SHIPPED",
    "DELIVERED",
    "CANCELLED",
  ]);
  const allowedParcels: Record<string, string[]> = {
    PENDING: ["PENDING"],
    PAID: ["PENDING", "PREPARED", "SHIPPED", "DELIVERED"],
    CANCELLED: ["CANCELLED"],
  };
  for (const order of s.orders) {
    assert(
      allowedStatuses.has(order.status),
      name("order-status-known"),
      `${order.id} ${order.status}`,
    );
    assert(
      order.parcels.length > 0,
      name("order-has-parcels"),
      `${order.id} has no parcel`,
    );
    const shipped = order.parcels.reduce(
      (sum, { quantity }) => sum + quantity,
      0,
    );
    assert(
      shipped === order.quantity,
      name("order-parcels-match-quantity"),
      `${order.id} parcels hold ${shipped}, ordered ${order.quantity}`,
    );
    for (const parcel of order.parcels) {
      assert(
        parcelStatuses.has(parcel.status),
        name("parcel-status-known"),
        `${order.id} parcel ${parcel.id} ${parcel.status}`,
      );
      assert(
        (allowedParcels[order.status] ?? []).includes(parcel.status),
        name("parcel-status-matches-order"),
        `${order.id} ${order.status} parcel ${parcel.status}`,
      );
      assert(
        parcel.quantity > 0,
        name("order-parcels-positive"),
        `${order.id} ${JSON.stringify(parcel)}`,
      );
      assert(
        parcel.locationId !== null && locationSet.has(parcel.locationId),
        name("order-parcels-alive-location"),
        `${order.id} ${JSON.stringify(parcel)}`,
      );
    }
  }

  const expectedReserved = new Map<string, number>();
  let pendingQuantity = 0;
  let takenQuantity = 0;
  for (const order of s.orders) {
    for (const parcel of order.parcels) {
      const locationId = parcel.locationId ?? "MISSING";
      if (parcel.status === "PENDING") {
        expectedReserved.set(
          locationId,
          (expectedReserved.get(locationId) ?? 0) + parcel.quantity,
        );
        pendingQuantity += parcel.quantity;
      }
      if (
        parcel.status === "PREPARED" ||
        parcel.status === "SHIPPED" ||
        parcel.status === "DELIVERED"
      ) {
        takenQuantity += parcel.quantity;
      }
    }
  }
  for (const level of s.levels) {
    const expected = expectedReserved.get(level.locationId) ?? 0;
    assert(
      level.reserved === expected,
      name("reserved-matches-pending-parcels"),
      `${level.locationId} level reserved ${level.reserved}, parcels ${expected}`,
    );
  }
  assert(
    totalReserved === pendingQuantity,
    name("total-reserved-matches-pending-parcels"),
    `reserved ${totalReserved}, pending ${pendingQuantity}`,
  );

  if (s.scenario !== 2) {
    assert(
      totalOnHand === INITIAL_STOCK - takenQuantity,
      name("onhand-equals-initial-minus-taken"),
      `on hand ${totalOnHand}, initial ${INITIAL_STOCK}, taken ${takenQuantity}`,
    );
  }

  const pooledAvailable = poolAvail(s);
  const expectedStoreState =
    pooledAvailable <= 0
      ? "out"
      : pooledAvailable <= LOW_STOCK_AT
        ? "low"
        : "in";
  assert(
    s.storefront.stockState === expectedStoreState,
    name("storefront-stock-state-exact"),
    `state ${s.storefront.stockState}, pool available ${pooledAvailable}`,
  );

  assert(
    s.drifts.level.length === 0,
    name("level-drift"),
    s.drifts.level.join(","),
  );
  assert(
    s.drifts.reserved.length === 0,
    name("reserved-drift"),
    s.drifts.reserved.join(","),
  );
  assert(
    s.drifts.allocation.length === 0,
    name("allocation-drift"),
    s.drifts.allocation.join(","),
  );
  assert(
    s.drifts.listing.length === 0,
    name("listing-drift"),
    s.drifts.listing.join(","),
  );
  assert(
    s.drifts.bundleStock.length === 0,
    name("bundle-stock-drift"),
    s.drifts.bundleStock.join(","),
  );
};

const checkReply = (action: Act, reply: Reply) => {
  const { code, status } = reply;
  if (action.op === "pay") {
    assert(status === 200, "webhook-pay-ok", `webhook ${status}`);
    return;
  }
  if (action.op === "buy") {
    if (status === 201) {
      return;
    }
    assert(
      status === 409 && code === "INSUFFICIENT_STOCK",
      "checkout-refused-insufficient",
      `checkout ${status} ${code ?? ""}`,
    );
    return;
  }
  if (action.op === "cancel") {
    if (status === 200) {
      return;
    }
    assert(
      status === 409 &&
        (code === "INVALID_STATUS_TRANSITION" ||
          code === "ORDER_REQUIRES_REFUND" ||
          code === "ORDER_ALREADY_PAID"),
      "cancel-conflict-code",
      `cancel ${status} ${code ?? ""}`,
    );
    return;
  }
  if (action.op === "fulfil") {
    if (status === 200) {
      return;
    }
    assert(
      status === 409 &&
        (code === "ORDER_NOT_PAID" ||
          code === "INVALID_FULFILLMENT_TRANSITION"),
      "fulfil-conflict-code",
      `fulfil ${status} ${code ?? ""}`,
    );
    return;
  }
  if (action.op === "patchPool") {
    if (status === 200) {
      return;
    }
    assert(
      status === 422 && code === "LOCATION_NOT_FOUND",
      "pool-patch-refusal-code",
      `pool patch ${status} ${code ?? ""}`,
    );
    return;
  }
  if (action.op === "moveStore") {
    assert(status === 200, "store-move-ok", `store move ${status} ${code ?? ""}`);
    return;
  }
  if (action.op === "transfer") {
    if (status === 200) {
      return;
    }
    assert(
      (status === 409 && code === "INSUFFICIENT_STOCK") ||
        (status === 422 && code === "LOCATION_NOT_FOUND"),
      "transfer-refusal-code",
      `transfer ${status} ${code ?? ""}`,
    );
    return;
  }
  if (action.op === "adjust" || action.op === "count") {
    if (status === 200) {
      return;
    }
    assert(
      status === 409 && code === "INSUFFICIENT_STOCK",
      "stock-write-refusal-code",
      `${action.op} ${status} ${code ?? ""}`,
    );
    return;
  }
  if (action.op === "createLocation") {
    if (status === 201) {
      return;
    }
    assert(
      status === 409 && code === "LOCATION_NAME_TAKEN",
      "create-location-refusal-code",
      `create location ${status} ${code ?? ""}`,
    );
    return;
  }
  if (action.op === "renameLocation") {
    if (status === 200) {
      return;
    }
    assert(
      status === 404 && code === "LOCATION_NOT_FOUND",
      "rename-location-refusal-code",
      `rename location ${status} ${code ?? ""}`,
    );
    return;
  }
  if (status === 200) {
    return;
  }
  assert(
    (status === 404 && code === "LOCATION_NOT_FOUND") ||
      (status === 409 &&
        (code === "LOCATION_HOLDS_STOCK" ||
          code === "LOCATION_IN_USE" ||
          code === "LAST_POOL_LOCATION")),
    "delete-location-refusal-code",
    `delete location ${status} ${code ?? ""}`,
  );
};

export default test<Act, {}, { shop: typeof shop }>({
  id: "location-pool-behavior",
  maxSteps: 14,
  concurrency: 2,
  hosts: { shop },
  state: () => ({}),
  choices(w): Choice<Act>[] {
    const scenario = scenarioOf(w.seed);
    const s = w.snapshots.shop;
    if (s.scenario !== scenario) {
      return [];
    }
    if (s.scenario === 0) {
      return choicesS0(s);
    }
    if (s.scenario === 1) {
      return choicesS1(s, w.step);
    }
    return choicesS2(s, w.step);
  },
  act(w, a) {
    w.hosts.shop.send(a);
  },
  reply(_w, sent, raw) {
    checkReply(sent.action as Act, raw as Reply);
  },
  check(w) {
    checkSnap(w.snapshots.shop);
  },
});
