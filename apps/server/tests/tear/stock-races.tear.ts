import type { Choice } from "@anomaly/tear/mbt";

import { testDb } from "../tear/harness";
import { installStubs } from "../tear/stubs";

const { treaty } = await import("@elysia/eden");
const { inventoryRouter } = await import("@rechop/server/modules/inventories");
const { locationRouter, stockPoolRouter } =
  await import("@rechop/server/modules/locations");
const { productsRouter } = await import("@rechop/server/modules/products");
const { ordersRouter } = await import("@rechop/server/modules/orders");
const { storeRouter } = await import("@rechop/server/modules/stores");
const { PUBLIC_ORIGIN_HEADER } = await import("@rechop/server/client");
const { originOf } = await import("@rechop/server/lib/hosts/origins");
const mbt = await import("@anomaly/tear/mbt");
const { choice, host, test } = mbt;
const assert: typeof mbt.assert = mbt.assert;
const {
  createLinkedVariant,
  createSession,
  createSessionCookie,
  createTestStock,
  createTestVariant,
  file,
  LOCALE,
  mockStripe,
  mockUtapi,
  named,
  randomLowerString,
  shippingAddress,
  shopOrigin,
  translated,
} = await import("../utils/helper");
const { serveDomains } = await import("../utils/stores");
const {
  allocationDrift,
  bundleStockDrift,
  levelDrift,
  listingDrift,
  reservedDrift,
} = await import("../utils/drift");
const { spiceWorldStoreId } = await import("../tear/harness");

const cumin = `${import.meta.dir}/../public/cumin.webp`;

async function ready() {
  await mockStripe();
  await mockUtapi();
  const headers = { cookie: await createSessionCookie(testDb) };
  const [first, second] = await Promise.all([
    createSession(testDb, "customer"),
    createSession(testDb, "customer"),
  ]);
  return {
    headers,
    buyerCookies: [first.cookie, second.cookie] as [string, string],
    inventoriesApi: treaty(inventoryRouter, { headers }),
    locationsApi: treaty(locationRouter, { headers }),
    poolsApi: treaty(stockPoolRouter, { headers })["stock-pools"],
    productsApi: treaty(productsRouter, { headers }),
    adminOrders: treaty(ordersRouter, { headers }),
    adminStores: treaty(storeRouter, { headers }),
    visitor: treaty(storeRouter),
  };
}

let readyPromise: ReturnType<typeof ready> | undefined;
const ensureReady = () => {
  readyPromise ??= ready();
  return readyPromise;
};

const drifts = async () => {
  const [level, reserved, allocation, listing] = await Promise.all([
    levelDrift(testDb),
    reservedDrift(testDb),
    allocationDrift(testDb),
    listingDrift(testDb),
  ]);
  return { level, reserved, allocation, listing };
};

const bundleDrifts = async () => {
  const [base, bundleStock] = await Promise.all([
    drifts(),
    bundleStockDrift(testDb),
  ]);
  return { ...base, bundleStock };
};

const scenarioOf = (seed: bigint): 0 | 1 | 2 => Number(seed % 3n) as 0 | 1 | 2;

type S1Act =
  { op: "checkout"; buyer: 0 | 1 } | { op: "cancel"; orderId: string };

interface S1Trial {
  orders: { id: string }[];
  productIds: [string, string];
  scenario: 0;
  stockId: string;
  variantIds: [string, string];
}

interface S1Snap {
  drifts: {
    level: string[];
    reserved: string[];
    allocation: string[];
    listing: string[];
  };
  levels: { locationId: string; onHand: number; reserved: number }[];
  onHand: number;
  orders: { id: string; status: string }[];
  products: { stockState: string; available: number | null }[];
  reserved: number;
  scenario: 0;
}

type S2Act =
  | { op: "buy"; buyer: 0 | 1 }
  | { op: "togglePool" }
  | { op: "transfer" }
  | { op: "cancel"; orderId: string };

interface S2Trial {
  inventoryId: string;
  orders: { id: string }[];
  origin: string;
  otherId: string;
  poolId: string;
  productId: string;
  scenario: 1;
  stockedId: string;
  storeId: string;
  variantId: string;
}

interface S2Snap {
  available: number;
  drifts: {
    level: string[];
    reserved: string[];
    allocation: string[];
    listing: string[];
  };
  levels: { locationId: string; onHand: number; reserved: number }[];
  orders: { id: string; status: string }[];
  otherId: string;
  poolLocations: string[];
  reserved: number;
  scenario: 1;
  stockedId: string;
  storeState: string;
}

type ComponentKey = "a" | "b" | "box";

type S3SlotOption =
  | { inventoryId: string }
  | { variantId: string }
  | { collectionId: string };

type S3SlotSnapOption = {
  inventoryId?: string | null;
  variantId?: string | null;
};

type S3SlotBody = {
  id: string;
  options: S3SlotOption[];
  quantity: number;
};

type S3Act =
  | { op: "sale"; buyer: 0 | 1 }
  | {
      op: "setSlot";
      slotId: string;
      quantity: number;
      slots: S3SlotBody[];
      version: number;
    }
  | { op: "adjust"; component: ComponentKey; delta: -1 | 1 }
  | { op: "cancel"; orderId: string };

interface S3Trial {
  componentInventories: Record<ComponentKey, string>;
  componentVariants: { a: string; b: string };
  orders: { id: string }[];
  packId: string;
  packVariantId: string;
  scenario: 2;
}

interface S3Snap {
  components: Record<ComponentKey, { available: number; reserved: number }>;
  drifts: {
    level: string[];
    reserved: string[];
    allocation: string[];
    listing: string[];
    bundleStock: string[];
  };
  orders: { id: string; status: string }[];
  pack: {
    version: number;
    available: number | null;
    stockState: string;
    slots: {
      id: string;
      options: S3SlotSnapOption[];
      quantity: number;
      component: string;
    }[];
  };
  scenario: 2;
}

type RaceAct = S1Act | S2Act | S3Act;
type RaceTrial = S1Trial | S2Trial | S3Trial;
type RaceSnap = S1Snap | S2Snap | S3Snap;

interface RaceReply {
  status: number;
}

const productView = (
  view:
    | {
        stockState?: string;
        variants?: { available?: number | null }[];
      }
    | null
    | undefined,
) => ({
  stockState: view?.stockState ?? "MISSING",
  available: view?.variants?.[0]?.available ?? null,
});

const shop = host<RaceTrial, RaceAct, RaceReply, RaceSnap>({
  open: async (ctx) => {
    installStubs();
    const c = await ensureReady();
    const scenario = scenarioOf(ctx.seed);
    if (scenario === 0) {
      const stock = await createTestStock(testDb, { onHand: 2, lowStockAt: 0 });
      const [a, b] = await Promise.all([
        createLinkedVariant(testDb, [
          { inventoryId: stock.id, quantityPerUnit: 1 },
        ]),
        createLinkedVariant(testDb, [
          { inventoryId: stock.id, quantityPerUnit: 1 },
        ]),
      ]);
      return {
        scenario: 0,
        stockId: stock.id,
        variantIds: [a.id, b.id],
        productIds: [a.productId, b.productId],
        orders: [],
      };
    }
    if (scenario === 1) {
      const { data: locationList, error: locationListError } =
        await c.locationsApi.locations.get();
      if (locationListError || !locationList?.[0]) {
        throw new Error(`locations: ${JSON.stringify(locationListError)}`);
      }
      const main = locationList[0];
      const { data: stocked, error: stockedError } =
        await c.locationsApi.locations.post({
          name: `Stocked ${randomLowerString(8)}`,
        });
      if (stockedError || !stocked) {
        throw new Error(`stocked location: ${JSON.stringify(stockedError)}`);
      }
      const { data: other, error: otherError } =
        await c.locationsApi.locations.post({
          name: `Other ${randomLowerString(8)}`,
        });
      if (otherError || !other) {
        throw new Error(`other location: ${JSON.stringify(otherError)}`);
      }
      const variant = await createTestVariant(testDb, {
        price: 1000,
        stock: 4,
        lowStockAt: 1,
      });
      const { error: transferError } = await c.inventoriesApi
        .inventories({ id: variant.inventoryId })
        .transfers.post({ from: main.id, to: stocked.id, quantity: 4 });
      if (transferError) {
        throw new Error(`initial transfer: ${JSON.stringify(transferError)}`);
      }
      const { data: pool, error: poolError } = await c.poolsApi.post({
        name: `Pool ${randomLowerString(8)}`,
        locations: [stocked.id],
      });
      if (poolError || !pool) {
        throw new Error(`pool: ${JSON.stringify(poolError)}`);
      }
      const handle = `shop-${randomLowerString(10)}`;
      const { data: store, error: storeError } =
        await c.adminStores.stores.post({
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
      return {
        scenario: 1,
        inventoryId: variant.inventoryId,
        variantId: variant.id,
        productId: variant.productId,
        stockedId: stocked.id,
        otherId: other.id,
        poolId: pool.id,
        storeId: store.id,
        origin: originOf(domain),
        orders: [],
      };
    }
    const [spiceA, spiceB, boxes] = await Promise.all([
      createTestVariant(testDb, { price: 400, stock: 4, lowStockAt: 1 }),
      createTestVariant(testDb, { price: 700, stock: 4, lowStockAt: 1 }),
      createTestStock(testDb, { onHand: 4, lowStockAt: 1 }),
    ]);
    const { data: pack, error: packError } = await c.productsApi.products.post({
      kind: "BUNDLE",
      translations: translated(`pack ${randomLowerString(8)}`),
      status: "PUBLISHED",
      images: [{ position: 0, file: file(cumin) }],
      variants: [
        {
          prices: [{ storeId: spiceWorldStoreId, amount: 2000 }],
          names: named("tasting box"),
          slots: [
            { quantity: 1, options: [{ variantId: spiceA.id }] },
            { quantity: 1, options: [{ variantId: spiceB.id }] },
            { quantity: 1, options: [{ inventoryId: boxes.id }] },
          ],
        },
      ],
    });
    if (packError || !pack) {
      throw new Error(`pack: ${JSON.stringify(packError)}`);
    }
    const packVariantId = pack.variants[0]?.id;
    if (!packVariantId) {
      throw new Error("pack has no variant");
    }
    return {
      scenario: 2,
      packId: pack.id,
      packVariantId,
      componentInventories: {
        a: spiceA.inventoryId,
        b: spiceB.inventoryId,
        box: boxes.id,
      },
      componentVariants: { a: spiceA.id, b: spiceB.id },
      orders: [],
    };
  },
  act: async (trial, a) => {
    const c = await ensureReady();
    if (a.op === "cancel") {
      const { status } = await c.adminOrders
        .orders({ id: a.orderId })
        .status.patch({ status: "CANCELLED" });
      return { status };
    }
    if (trial.scenario === 0) {
      if (a.op !== "checkout") {
        throw new Error(`unexpected action ${a.op}`);
      }
      const { data, status } = await treaty(ordersRouter, {
        headers: {
          cookie: c.buyerCookies[a.buyer],
          [PUBLIC_ORIGIN_HEADER]: shopOrigin,
        },
      }).orders.checkout.post({
        items: [{ variantId: trial.variantIds[a.buyer], quantity: 1 }],
        shippingAddress,
        locale: LOCALE,
      });
      if (data?.order) {
        trial.orders.push({ id: data.order.id });
      }
      return { status };
    }
    if (trial.scenario === 1) {
      if (a.op === "buy") {
        const { data, status } = await treaty(ordersRouter, {
          headers: {
            cookie: c.buyerCookies[a.buyer],
            [PUBLIC_ORIGIN_HEADER]: trial.origin,
          },
        }).orders.checkout.post({
          items: [{ variantId: trial.variantId, quantity: 1 }],
          shippingAddress,
          locale: LOCALE,
        });
        if (data?.order) {
          trial.orders.push({ id: data.order.id });
        }
        return { status };
      }
      if (a.op === "togglePool") {
        const { data: current, error: currentError } = await c
          .poolsApi({
            stockPoolId: trial.poolId,
          })
          .get();
        if (currentError || !current) {
          throw new Error(`pool read: ${JSON.stringify(currentError)}`);
        }
        const next = current.locations.includes(trial.stockedId)
          ? [trial.otherId]
          : [trial.otherId, trial.stockedId];
        const { status } = await c
          .poolsApi({
            stockPoolId: trial.poolId,
          })
          .patch({ locations: next });
        return { status };
      }
      if (a.op === "transfer") {
        const { status } = await c.inventoriesApi
          .inventories({ id: trial.inventoryId })
          .transfers.post({
            from: trial.stockedId,
            to: trial.otherId,
            quantity: 1,
          });
        return { status };
      }
      throw new Error(`unexpected action ${a.op}`);
    }
    if (a.op === "sale") {
      const { data, status } = await treaty(ordersRouter, {
        headers: {
          cookie: c.buyerCookies[a.buyer],
          [PUBLIC_ORIGIN_HEADER]: shopOrigin,
        },
      }).orders.checkout.post({
        items: [{ variantId: trial.packVariantId, quantity: 1 }],
        shippingAddress,
        locale: LOCALE,
      });
      if (data?.order) {
        trial.orders.push({ id: data.order.id });
      }
      return { status };
    }
    if (a.op === "setSlot") {
      const { status } = await c.productsApi
        .products({ id: trial.packId })
        .patch(
          {
            variants: {
              update: [
                {
                  id: trial.packVariantId,
                  slots: a.slots,
                },
              ],
            },
          },
          { headers: { "x-version": a.version } },
        );
      return { status };
    }
    if (a.op === "adjust") {
      const { status } = await c.inventoriesApi
        .inventories({ id: trial.componentInventories[a.component] })
        .patch({ adjust: a.delta });
      return { status };
    }
    throw new Error(`unexpected action ${a.op}`);
  },
  observe: async (trial) => {
    const c = await ensureReady();
    if (trial.scenario === 0) {
      const [stockRes, levelsRes, productA, productB, driftResult] =
        await Promise.all([
          c.inventoriesApi.inventories({ id: trial.stockId }).get(),
          c.inventoriesApi.inventories({ id: trial.stockId }).levels.get(),
          c.productsApi
            .products({ id: trial.productIds[0] })
            .get({ query: { locale: LOCALE } }),
          c.productsApi
            .products({ id: trial.productIds[1] })
            .get({ query: { locale: LOCALE } }),
          drifts(),
        ]);
      const orders = await Promise.all(
        trial.orders.map(async ({ id }) => {
          const { data } = await c.adminOrders.orders({ id }).get();
          return { id, status: data?.status ?? "MISSING" };
        }),
      );
      return {
        scenario: 0,
        onHand: stockRes.data
          ? stockRes.data.quantity + stockRes.data.reserved
          : -1,
        reserved: stockRes.data?.reserved ?? -1,
        levels: (levelsRes.data ?? []).map(
          ({ locationId, onHand, reserved }) => ({
            locationId,
            onHand,
            reserved,
          }),
        ),
        products: [productView(productA.data), productView(productB.data)],
        orders,
        drifts: driftResult,
      };
    }
    if (trial.scenario === 1) {
      const [stockRes, levelsRes, poolRes, shopRes, driftResult, ...orderRows] =
        await Promise.all([
          c.inventoriesApi.inventories({ id: trial.inventoryId }).get(),
          c.inventoriesApi.inventories({ id: trial.inventoryId }).levels.get(),
          c.poolsApi({ stockPoolId: trial.poolId }).get(),
          c.visitor
            .stores({ storeId: trial.storeId })
            .products({ id: trial.productId })
            .get({ query: { locale: LOCALE } }),
          drifts(),
          ...trial.orders.map(async ({ id }) => {
            const { data } = await c.adminOrders.orders({ id }).get();
            return { id, status: data?.status ?? "MISSING" };
          }),
        ]);
      return {
        scenario: 1,
        available: stockRes.data?.quantity ?? -1,
        reserved: stockRes.data?.reserved ?? -1,
        levels: (levelsRes.data ?? []).map(
          ({ locationId, onHand, reserved }) => ({
            locationId,
            onHand,
            reserved,
          }),
        ),
        poolLocations: poolRes.data?.locations ?? [],
        stockedId: trial.stockedId,
        otherId: trial.otherId,
        storeState: shopRes.data?.stockState ?? "MISSING",
        orders: orderRows as { id: string; status: string }[],
        drifts: driftResult as Awaited<ReturnType<typeof drifts>>,
      };
    }
    const [packRes, aRes, bRes, boxRes, driftResult, ...orderRows] =
      await Promise.all([
        c.productsApi
          .products({ id: trial.packId })
          .get({ query: { locale: LOCALE } }),
        c.inventoriesApi
          .inventories({ id: trial.componentInventories.a })
          .get(),
        c.inventoriesApi
          .inventories({ id: trial.componentInventories.b })
          .get(),
        c.inventoriesApi
          .inventories({ id: trial.componentInventories.box })
          .get(),
        bundleDrifts(),
        ...trial.orders.map(async ({ id }) => {
          const { data } = await c.adminOrders.orders({ id }).get();
          return { id, status: data?.status ?? "MISSING" };
        }),
      ]);
    const view = packRes.data as unknown as
      | {
          version?: number;
          stockState?: string;
          variants?: {
            available?: number | null;
            slots?: {
              id: string;
              quantity: number;
              options?: {
                variantId?: string | null;
                inventoryId?: string | null;
              }[];
            }[];
          }[];
        }
      | null
      | undefined;
    const variant = view?.variants?.[0];
    const slots = (variant?.slots ?? []).map((slot) => {
      const option = slot.options?.[0];
      const component =
        option?.inventoryId === trial.componentInventories.box
          ? "box"
          : option?.variantId === trial.componentVariants.a
            ? "a"
            : option?.variantId === trial.componentVariants.b
              ? "b"
              : "unknown";
      return {
        id: slot.id,
        options: slot.options ?? [],
        quantity: slot.quantity,
        component,
      };
    });
    return {
      scenario: 2,
      pack: {
        version: view?.version ?? 0,
        available: variant?.available ?? null,
        stockState: view?.stockState ?? "MISSING",
        slots,
      },
      components: {
        a: {
          available: aRes.data?.quantity ?? -1,
          reserved: aRes.data?.reserved ?? -1,
        },
        b: {
          available: bRes.data?.quantity ?? -1,
          reserved: bRes.data?.reserved ?? -1,
        },
        box: {
          available: boxRes.data?.quantity ?? -1,
          reserved: boxRes.data?.reserved ?? -1,
        },
      },
      orders: orderRows as { id: string; status: string }[],
      drifts: driftResult as Awaited<ReturnType<typeof bundleDrifts>>,
    };
  },
  close: () => {},
});

const choicesS1 = (s: S1Snap): Choice<S1Act>[] => {
  const acts: Choice<S1Act>[] = [];
  const available = s.onHand - s.reserved;
  if (available > 0) {
    acts.push(choice<S1Act>({ op: "checkout", buyer: 0 }, 2));
    acts.push(choice<S1Act>({ op: "checkout", buyer: 1 }, 2));
  }
  for (const { id, status } of s.orders) {
    if (status === "PENDING") {
      acts.push(choice<S1Act>({ op: "cancel", orderId: id }, 2));
    }
  }
  return acts;
};

const choicesS2 = (s: S2Snap): Choice<S2Act>[] => {
  const acts: Choice<S2Act>[] = [];
  const byLocation = Object.fromEntries(s.levels.map((l) => [l.locationId, l]));
  const poolAvailable = s.poolLocations.reduce((sum, locationId) => {
    const l = byLocation[locationId];
    return sum + (l ? l.onHand - l.reserved : 0);
  }, 0);
  if (poolAvailable > 0) {
    acts.push(choice<S2Act>({ op: "buy", buyer: 0 }, 2));
    acts.push(choice<S2Act>({ op: "buy", buyer: 1 }, 2));
  }
  acts.push(choice<S2Act>({ op: "togglePool" }, 2));
  const stocked = byLocation[s.stockedId];
  if (stocked && stocked.onHand - stocked.reserved > 0) {
    acts.push(choice<S2Act>({ op: "transfer" }));
  }
  for (const { id, status } of s.orders) {
    if (status === "PENDING") {
      acts.push(choice<S2Act>({ op: "cancel", orderId: id }));
    }
  }
  return acts;
};

const choicesS3 = (s: S3Snap, step: number): Choice<S3Act>[] => {
  const acts: Choice<S3Act>[] = [];
  if ((s.pack.available ?? 0) > 0) {
    acts.push(choice<S3Act>({ op: "sale", buyer: 0 }, 2));
    acts.push(choice<S3Act>({ op: "sale", buyer: 1 }, 2));
  }
  const slot = s.pack.slots.find((candidate) => candidate.component === "a");
  if (slot) {
    acts.push(
      choice<S3Act>({
        op: "setSlot",
        slotId: slot.id,
        quantity: slot.quantity === 1 ? 2 : 1,
        slots: s.pack.slots.map((candidate) => ({
          id: candidate.id,
          options: candidate.options.flatMap<S3SlotOption>((option) =>
            option.variantId
              ? [{ variantId: option.variantId }]
              : option.inventoryId
                ? [{ inventoryId: option.inventoryId }]
                : [],
          ),
          quantity:
            candidate.id === slot.id
              ? slot.quantity === 1
                ? 2
                : 1
              : candidate.quantity,
        })),
        version: s.pack.version,
      }),
    );
  }
  const order: ComponentKey[] = ["a", "b", "box"];
  const picked = order[step % order.length] ?? "a";
  const stock = s.components[picked];
  if (stock.available + stock.reserved > 0) {
    acts.push(choice<S3Act>({ op: "adjust", component: picked, delta: -1 }, 2));
  }
  if (stock.available + stock.reserved < 8) {
    acts.push(choice<S3Act>({ op: "adjust", component: picked, delta: 1 }, 2));
  }
  for (const { id, status } of s.orders) {
    if (status === "PENDING") {
      acts.push(choice<S3Act>({ op: "cancel", orderId: id }));
    }
  }
  return acts;
};

const checkS1 = (s: S1Snap) => {
  assert(s.onHand === 2, "s1-on-hand-constant", `onHand ${s.onHand}`);
  assert(s.reserved >= 0, "s1-reserved-non-negative", `reserved ${s.reserved}`);
  assert(
    s.onHand >= s.reserved,
    "s1-reserved-within-on-hand",
    `onHand ${s.onHand}, reserved ${s.reserved}`,
  );
  const levelOnHand = s.levels.reduce((sum, l) => sum + l.onHand, 0);
  const levelReserved = s.levels.reduce((sum, l) => sum + l.reserved, 0);
  assert(
    levelOnHand === s.onHand,
    "s1-levels-match-on-hand",
    `levels ${levelOnHand}, stock ${s.onHand}`,
  );
  assert(
    levelReserved === s.reserved,
    "s1-levels-match-reserved",
    `levels ${levelReserved}, stock ${s.reserved}`,
  );
  assert(
    s.levels.every(
      (l) => l.onHand >= 0 && l.reserved >= 0 && l.onHand >= l.reserved,
    ),
    "s1-levels-valid",
    JSON.stringify(s.levels),
  );
  assert(
    s.orders.every((o) => o.status === "PENDING" || o.status === "CANCELLED"),
    "s1-order-status-known",
    JSON.stringify(s.orders),
  );
  const pending = s.orders.filter((o) => o.status === "PENDING").length;
  assert(
    s.reserved === pending,
    "s1-reserved-equals-pending-orders",
    `reserved ${s.reserved}, pending ${pending}`,
  );
  const available = s.onHand - s.reserved;
  const expected = available <= 0 ? "out" : "in";
  const [pa, pb] = s.products;
  assert(
    pa?.stockState === expected,
    "s1-product-a-listing",
    `state ${pa?.stockState}, expected ${expected}`,
  );
  assert(
    pb?.stockState === expected,
    "s1-product-b-listing",
    `state ${pb?.stockState}, expected ${expected}`,
  );
  assert(
    pa?.available === available,
    "s1-product-a-available",
    `available ${pa?.available}, expected ${available}`,
  );
  assert(
    pb?.available === available,
    "s1-product-b-available",
    `available ${pb?.available}, expected ${available}`,
  );
  assert(
    s.drifts.level.length === 0,
    "s1-level-drift",
    s.drifts.level.join(","),
  );
  assert(
    s.drifts.reserved.length === 0,
    "s1-reserved-drift",
    s.drifts.reserved.join(","),
  );
  assert(
    s.drifts.allocation.length === 0,
    "s1-allocation-drift",
    s.drifts.allocation.join(","),
  );
  assert(
    s.drifts.listing.length === 0,
    "s1-listing-drift",
    s.drifts.listing.join(","),
  );
};

const checkS2 = (s: S2Snap) => {
  const onHand = s.available + s.reserved;
  assert(
    s.available >= 0,
    "s2-available-non-negative",
    `available ${s.available}`,
  );
  assert(s.reserved >= 0, "s2-reserved-non-negative", `reserved ${s.reserved}`);
  assert(
    onHand === 4,
    "s2-on-hand-constant",
    `on hand ${onHand} (available ${s.available}, reserved ${s.reserved})`,
  );
  const levelOnHand = s.levels.reduce((sum, l) => sum + l.onHand, 0);
  const levelReserved = s.levels.reduce((sum, l) => sum + l.reserved, 0);
  assert(
    levelOnHand === onHand,
    "s2-stock-conserved",
    `levels on hand ${levelOnHand}, stock ${onHand}`,
  );
  assert(
    levelReserved === s.reserved,
    "s2-levels-match-reserved",
    `levels ${levelReserved}, stock ${s.reserved}`,
  );
  assert(
    s.levels.every(
      (l) => l.onHand >= 0 && l.reserved >= 0 && l.onHand >= l.reserved,
    ),
    "s2-levels-valid",
    JSON.stringify(s.levels),
  );
  assert(
    s.orders.every((o) => o.status === "PENDING" || o.status === "CANCELLED"),
    "s2-order-status-known",
    JSON.stringify(s.orders),
  );
  const pending = s.orders.filter((o) => o.status === "PENDING").length;
  assert(
    s.reserved === pending,
    "s2-reserved-equals-pending-orders",
    `reserved ${s.reserved}, pending ${pending}`,
  );
  assert(
    s.poolLocations.length > 0,
    "s2-pool-has-locations",
    JSON.stringify(s.poolLocations),
  );
  const byLocation = Object.fromEntries(s.levels.map((l) => [l.locationId, l]));
  const poolAvailable = s.poolLocations.reduce((sum, locationId) => {
    const l = byLocation[locationId];
    return sum + (l ? l.onHand - l.reserved : 0);
  }, 0);
  const expected =
    poolAvailable <= 0 ? "out" : poolAvailable <= 1 ? "low" : "in";
  assert(
    s.storeState === expected,
    "s2-store-stock-state",
    `store ${s.storeState}, pool available ${poolAvailable}, expected ${expected}`,
  );
  assert(
    s.drifts.level.length === 0,
    "s2-level-drift",
    s.drifts.level.join(","),
  );
  assert(
    s.drifts.reserved.length === 0,
    "s2-reserved-drift",
    s.drifts.reserved.join(","),
  );
  assert(
    s.drifts.allocation.length === 0,
    "s2-allocation-drift",
    s.drifts.allocation.join(","),
  );
  assert(
    s.drifts.listing.length === 0,
    "s2-listing-drift",
    s.drifts.listing.join(","),
  );
};

const checkS3 = (s: S3Snap) => {
  for (const key of ["a", "b", "box"] as const) {
    const component = s.components[key];
    assert(
      component.available >= 0,
      `s3-${key}-available-non-negative`,
      `available ${component.available}`,
    );
    assert(
      component.reserved >= 0,
      `s3-${key}-reserved-non-negative`,
      `reserved ${component.reserved}`,
    );
  }
  assert(
    s.orders.every((o) => o.status === "PENDING" || o.status === "CANCELLED"),
    "s3-order-status-known",
    JSON.stringify(s.orders),
  );
  const slotOf = (component: ComponentKey) =>
    s.pack.slots.find((slot) => slot.component === component);
  const needed = (component: ComponentKey) => slotOf(component)?.quantity ?? 1;
  const availableOf = (component: ComponentKey) =>
    s.components[component].available;
  const availA = availableOf("a");
  const availB = availableOf("b");
  const availBox = availableOf("box");
  const expectedAvailable = Math.min(
    Math.floor(availA / needed("a")),
    Math.floor(availB / needed("b")),
    Math.floor(availBox / needed("box")),
  );
  assert(
    s.pack.available === expectedAvailable,
    "s3-pack-available-exact",
    `pack ${s.pack.available}, components ${availA}/${availB}/${availBox}, needs ${needed("a")}/${needed("b")}/${needed("box")}, reserved ${s.components.a.reserved}/${s.components.b.reserved}/${s.components.box.reserved}`,
  );
  const low = availA <= 1 || availB <= 1 || availBox <= 1;
  const expectedState = expectedAvailable <= 0 ? "out" : low ? "low" : "in";
  assert(
    s.pack.stockState === expectedState,
    "s3-pack-listing",
    `state ${s.pack.stockState}, expected ${expectedState}`,
  );
  assert(
    s.drifts.level.length === 0,
    "s3-level-drift",
    s.drifts.level.join(","),
  );
  assert(
    s.drifts.reserved.length === 0,
    "s3-reserved-drift",
    s.drifts.reserved.join(","),
  );
  assert(
    s.drifts.allocation.length === 0,
    "s3-allocation-drift",
    s.drifts.allocation.join(","),
  );
  assert(
    s.drifts.listing.length === 0,
    "s3-listing-drift",
    s.drifts.listing.join(","),
  );
  assert(
    s.drifts.bundleStock.length === 0,
    "s3-bundle-stock-drift",
    s.drifts.bundleStock.join(","),
  );
};

export default test<RaceAct, {}, { shop: typeof shop }>({
  id: "stock-races",
  maxSteps: 16,
  concurrency: 2,
  hosts: { shop },
  cover: { s1: 0, s2: 0, s3: 0 },
  state: () => ({}),
  choices(w): Choice<RaceAct>[] {
    const scenario = scenarioOf(w.seed);
    const s = w.snapshots.shop;
    if (s.scenario !== scenario) {
      return [];
    }
    if (s.scenario === 0) {
      return choicesS1(s);
    }
    if (s.scenario === 1) {
      return choicesS2(s);
    }
    return choicesS3(s, w.step);
  },
  act(w, a) {
    w.hosts.shop.send(a);
  },
  check(w) {
    const s = w.snapshots.shop;
    w.collect(`s${s.scenario + 1}`);
    if (s.scenario === 0) {
      checkS1(s);
    } else if (s.scenario === 1) {
      checkS2(s);
    } else {
      checkS3(s);
    }
  },
});
