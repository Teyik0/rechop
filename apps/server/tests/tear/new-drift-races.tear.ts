import type { Choice } from "@anomaly/tear/mbt";

import { testDb } from "../tear/harness";
import { installStubs } from "../tear/stubs";

const { treaty } = await import("@elysia/eden");
const { inventoryRouter } = await import("@rechop/server/modules/inventories");
const { locationRouter, stockPoolRouter } =
  await import("@rechop/server/modules/locations");
const { ordersRouter } = await import("@rechop/server/modules/orders");
const { productsRouter } = await import("@rechop/server/modules/products");
const { storeRouter } = await import("@rechop/server/modules/stores");
const { PUBLIC_ORIGIN_HEADER } = await import("@rechop/server/client");
const { originOf } = await import("@rechop/server/lib/hosts/origins");
const authPlugin = await import("@rechop/server/plugins/auth.plugin");
const { stripeClient } = await import("@rechop/server/lib/stripe");
const mbt = await import("@anomaly/tear/mbt");
const { choice, host, test } = mbt;
const assert: typeof mbt.assert = mbt.assert;
const {
  createLinkedVariant,
  createSession,
  createSessionCookie,
  createTestCategory,
  createTestVariant,
  file,
  LOCALE,
  mockStripe,
  mockUtapi,
  named,
  ownStock,
  randomLowerString,
  shippingAddress,
  translated,
} = await import("../utils/helper");
const { serveDomains } = await import("../utils/stores");
const { spiceWorldStoreId } = await import("../tear/harness");
const drift = await import("../utils/drift");

await mockStripe();
await mockUtapi();

interface Reply {
  code: string | null;
  status: number;
}

interface OrderRef {
  id: string;
  stripeSessionId: string;
  totalAmount: number;
}

interface DriftSnap {
  allocation: string[];
  bundleStock: string[];
  cartKey: string[];
  discountUsed: string[];
  fulfillment: string[];
  level: string[];
  listing: string[];
  orderDiscount: string[];
  orderNumber: string[];
  priceListListing: string[];
  reserved: string[];
  storeStock: string[];
  surcharge: string[];
  unusedPriceList: string[];
  usage: string[];
}

let openSequence = 0;

const nextSuffix = () => {
  const current = openSequence;
  openSequence += 1;
  return `${randomLowerString(8)}${current}`;
};

let webhookRequest = 0;
const webhookIp = () => {
  const current = webhookRequest;
  webhookRequest += 1;
  return `198.51.${Math.floor(current / 254) % 256}.${(current % 254) + 1}`;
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

const sendPaidWebhook = async (order: OrderRef) => {
  const payload = JSON.stringify({
    id: `evt_${crypto.randomUUID()}`,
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
  if (response.status !== 200) {
    throw new Error(`paid webhook failed: ${response.status}`);
  }
};

const stringDrifts = async (): Promise<DriftSnap> => {
  const storeStockPromise = drift.storeStockDrift(testDb);
  const [listing, priceListListing, surcharge, unusedPriceList, level, usage] =
    await Promise.all([
      drift.listingDrift(testDb),
      drift.priceListListingDrift(testDb),
      drift.surchargeDrift(testDb),
      drift.unusedPriceListDrift(testDb),
      drift.levelDrift(testDb),
      drift.usageDrift(testDb),
    ]);
  const [
    reserved,
    fulfillment,
    discountUsed,
    orderDiscount,
    bundleStock,
    allocation,
  ] = await Promise.all([
    drift.reservedDrift(testDb),
    drift.fulfillmentDrift(testDb),
    drift.discountUsedDrift(testDb),
    drift.orderDiscountDrift(testDb),
    drift.bundleStockDrift(testDb),
    drift.allocationDrift(testDb),
  ]);
  const [orderNumber, cartKey, storeStock] = await Promise.all([
    drift.orderNumberDrift(testDb),
    drift.cartKeyDrift(testDb),
    storeStockPromise,
  ]);
  return {
    allocation,
    bundleStock,
    cartKey,
    discountUsed,
    fulfillment,
    level,
    listing,
    orderDiscount,
    orderNumber,
    priceListListing: priceListListing.map(
      ({ priceListId, productId }) => `${priceListId}:${productId}`,
    ),
    reserved,
    storeStock: storeStock.map(({ key }) => key),
    surcharge,
    unusedPriceList: unusedPriceList.map(({ id }) => id),
    usage,
  };
};

const assertDrifts = (label: string, d: DriftSnap) => {
  assert(
    d.allocation.length === 0,
    `${label}-drift-allocation`,
    d.allocation.join(","),
  );
  assert(
    d.bundleStock.length === 0,
    `${label}-drift-bundle-stock`,
    d.bundleStock.join(","),
  );
  assert(
    d.cartKey.length === 0,
    `${label}-drift-cart-key`,
    d.cartKey.join(","),
  );
  assert(
    d.discountUsed.length === 0,
    `${label}-drift-discount-used`,
    d.discountUsed.join(","),
  );
  assert(
    d.fulfillment.length === 0,
    `${label}-drift-fulfillment`,
    d.fulfillment.join(","),
  );
  assert(d.level.length === 0, `${label}-drift-level`, d.level.join(","));
  assert(d.listing.length === 0, `${label}-drift-listing`, d.listing.join(","));
  assert(
    d.orderDiscount.length === 0,
    `${label}-drift-order-discount`,
    d.orderDiscount.join(","),
  );
  assert(
    d.orderNumber.length === 0,
    `${label}-drift-order-number`,
    d.orderNumber.join(","),
  );
  assert(
    d.priceListListing.length === 0,
    `${label}-drift-price-list-listing`,
    d.priceListListing.join(","),
  );
  assert(
    d.reserved.length === 0,
    `${label}-drift-reserved`,
    d.reserved.join(","),
  );
  assert(
    d.storeStock.length === 0,
    `${label}-drift-store-stock`,
    d.storeStock.join(","),
  );
  assert(
    d.surcharge.length === 0,
    `${label}-drift-surcharge`,
    d.surcharge.join(","),
  );
  assert(
    d.unusedPriceList.length === 0,
    `${label}-drift-unused-price-list`,
    d.unusedPriceList.join(","),
  );
  assert(d.usage.length === 0, `${label}-drift-usage`, d.usage.join(","));
};

const sortedRecord = (record: Record<string, number>) =>
  Object.fromEntries(
    Object.entries(record).toSorted(([a], [b]) => a.localeCompare(b)),
  );

async function ready() {
  const cookie = await createSessionCookie(testDb);
  const headers = { cookie };
  const [first, second] = await Promise.all([
    createSession(testDb, "customer"),
    createSession(testDb, "customer"),
  ]);
  return {
    adminOrders: treaty(ordersRouter, { headers }),
    adminProducts: treaty(productsRouter, { headers }),
    adminStores: treaty(storeRouter, { headers }),
    adminInventories: treaty(inventoryRouter, { headers }),
    adminLocations: treaty(locationRouter, { headers }),
    adminPools: treaty(stockPoolRouter, { headers })["stock-pools"],
    buyerCookies: [first.cookie, second.cookie] as [string, string],
  };
}

let readyPromise: ReturnType<typeof ready> | undefined;
const ensureReady = () => {
  readyPromise ??= ready();
  return readyPromise;
};

interface S0ParcelSnap {
  id: string;
  items: { orderItemId: string; quantity: number | null }[];
  locationId: string | null;
  status: string;
}

interface S0OrderSnap {
  fulfillments: S0ParcelSnap[];
  id: string;
  shipping: string | null;
  status: string;
}

interface S0Outcome {
  code: string | null;
  kind: "move" | "advance" | "refund";
  round: 0 | 1 | 2;
  status: number;
}

interface S0Trial {
  awayId: string;
  cachedOrder: S0OrderSnap | null;
  cardItemId: string;
  farId: string;
  inventoryId: string;
  mainId: string;
  nearId: string;
  orderId: string;
  outcomes: S0Outcome[];
  pepperItemId: string;
  scenario: 0;
  starts: [number, number, number];
  targets: [string | null, string | null, string | null];
}

interface S0Snap {
  awayId: string;
  cardItemId: string;
  drifts: DriftSnap;
  farId: string;
  levels: { locationId: string; onHand: number; reserved: number }[];
  mainId: string;
  nearId: string;
  order: S0OrderSnap | null;
  outcomes: S0Outcome[];
  pepperItemId: string;
  scenario: 0;
}

type S0Act = { op: "race"; round: 0 | 1 | 2; s: "s0" };

interface S1SlotSnap {
  id: string;
  options: { surcharges: Record<string, number>; variantId: string }[];
  quantity: number;
}

interface S1PackSnap {
  fromPrice: Record<string, number>;
  prices: Record<string, number>;
  slots: S1SlotSnap[];
  version: number;
}

interface S1Outcome {
  code: string | null;
  kind: "price" | "detach" | "surcharge";
  round: 0 | 1;
  status: number;
}

interface S1Trial {
  cachedPack: S1PackSnap | null;
  orderId: string;
  outcomes: S1Outcome[];
  packId: string;
  packVariantId: string;
  pepperVariantId: string;
  roundPack: [S1PackSnap | null, S1PackSnap | null];
  saltVariantId: string;
  scenario: 1;
  starts: [number, number];
  storeAId: string;
  storeBId: string;
}

interface S1OrderSnap {
  items: {
    quantity: number;
    totalPrice: number;
    unitPrice: number;
    variantId: string | null;
  }[];
  status: string;
}

interface S1Snap {
  drifts: DriftSnap;
  order: S1OrderSnap | null;
  outcomes: S1Outcome[];
  pack: S1PackSnap;
  packVariantId: string;
  pepperVariantId: string;
  saltVariantId: string;
  scenario: 1;
  storeAId: string;
  storeBId: string;
  stores: { a: { shares: string[] }; b: { shares: string[] } };
}

interface S1ActionSlot {
  id: string;
  options: {
    surcharges?: { amount: number; storeId: string }[];
    variantId: string;
  }[];
  quantity: number;
}

type S1Act = { op: "race"; round: 0 | 1; s: "s1" };

type S2Act = { op: "race"; round: 0 | 1 | 2; s: "s2" };

interface S2Outcome {
  code: string | null;
  kind:
    | "poolLocations"
    | "adjust"
    | "transfer"
    | "storePool"
    | "storePrices";
  round: 0 | 1 | 2;
  status: number;
}

interface S2Trial {
  farId: string;
  inventory1Id: string;
  inventory2Id: string;
  mainId: string;
  nearId: string;
  outcomes: S2Outcome[];
  pool1Id: string;
  pool2Id: string;
  product1Id: string;
  product2Id: string;
  scenario: 2;
  starts: [number, number, number];
  storeId: string;
}

interface S2Figure {
  stockState: string;
  totalStock: number | null;
}

interface S2Snap {
  drifts: DriftSnap;
  farId: string;
  inventory1Id: string;
  inventory2Id: string;
  mainId: string;
  nearId: string;
  outcomes: S2Outcome[];
  pool1Id: string;
  pool2Id: string;
  product1Id: string;
  product2Id: string;
  products: { one: S2Figure; two: S2Figure };
  scenario: 2;
  stockPoolId: string;
  stocks: {
    one: { available: number; reserved: number };
    two: { available: number; reserved: number };
  };
  storeId: string;
  storeShares: string[];
}

type WorldTrial = S0Trial | S1Trial | S2Trial;
type WorldSnap = S0Snap | S1Snap | S2Snap;
type Action = S0Act | S1Act | S2Act;

const scenarioOf = (seed: bigint): 0 | 1 | 2 => {
  const rest = seed < 0n ? -seed : seed;
  return Number(rest % 3n) as 0 | 1 | 2;
};

const arrangeS0 = async (
  c: Awaited<ReturnType<typeof ready>>,
): Promise<S0Trial> => {
  const suffix = nextSuffix();
  const { data: locationList, error: locationListError } =
    await c.adminLocations.locations.get();
  const main = locationList?.[0];
  if (locationListError || !main) {
    throw new Error(`locations failed: ${JSON.stringify(locationListError)}`);
  }
  const [nearRes, farRes, awayRes] = await Promise.all([
    c.adminLocations.locations.post({ name: `Near ${suffix}` }),
    c.adminLocations.locations.post({ name: `Far ${suffix}` }),
    c.adminLocations.locations.post({ name: `Away ${suffix}` }),
  ]);
  if (
    nearRes.error ||
    !nearRes.data ||
    farRes.error ||
    !farRes.data ||
    awayRes.error ||
    !awayRes.data
  ) {
    throw new Error("parcel locations failed");
  }
  const near = nearRes.data;
  const far = farRes.data;
  const away = awayRes.data;
  const { data: pool, error: poolError } = await c.adminPools.post({
    name: `Parcel pool ${suffix}`,
    locations: [near.id, far.id],
  });
  if (poolError || !pool) {
    throw new Error(`pool failed: ${JSON.stringify(poolError)}`);
  }
  const handle = `shop-parcel-${suffix}`;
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
    throw new Error(`store failed: ${JSON.stringify(storeError)}`);
  }
  const domain = `${handle}.example.com`;
  await serveDomains(testDb, store.id, { add: [domain] });
  const pepper = await createTestVariant(testDb, {
    price: 1000,
    stock: 10,
    lowStockAt: 1,
  });
  const card = await createLinkedVariant(testDb, [], 500);
  const nearTransfer = await c.adminInventories
    .inventories({ id: pepper.inventoryId })
    .transfers.post({ from: main.id, to: near.id, quantity: 2 });
  if (nearTransfer.error) {
    throw new Error(`near transfer failed: ${JSON.stringify(nearTransfer.error)}`);
  }
  const farTransfer = await c.adminInventories
    .inventories({ id: pepper.inventoryId })
    .transfers.post({ from: main.id, to: far.id, quantity: 1 });
  if (farTransfer.error) {
    throw new Error(`far transfer failed: ${JSON.stringify(farTransfer.error)}`);
  }
  const awayTransfer = await c.adminInventories
    .inventories({ id: pepper.inventoryId })
    .transfers.post({ from: main.id, to: away.id, quantity: 3 });
  if (awayTransfer.error) {
    throw new Error(`away transfer failed: ${JSON.stringify(awayTransfer.error)}`);
  }
  const { data: placed, error: checkoutError, status: checkoutStatus } =
    await treaty(ordersRouter, {
      headers: {
        cookie: c.buyerCookies[0],
        [PUBLIC_ORIGIN_HEADER]: originOf(domain),
      },
    }).orders.checkout.post({
      items: [
        { variantId: pepper.id, quantity: 3 },
        { variantId: card.id, quantity: 4 },
      ],
      shippingAddress,
      locale: LOCALE,
    });
  if (checkoutError || !placed) {
    throw new Error(
      `checkout failed: ${checkoutStatus} ${JSON.stringify(checkoutError)}`,
    );
  }
  await sendPaidWebhook(placed.order);
  const { data: order, error: orderError } = await c.adminOrders
    .orders({ id: placed.order.id })
    .get();
  if (orderError || !order) {
    throw new Error(`order read failed: ${JSON.stringify(orderError)}`);
  }
  const pepperItem = order.items.find(
    ({ variantId }) => variantId === pepper.id,
  );
  const cardItem = order.items.find(({ variantId }) => variantId === card.id);
  if (!(pepperItem && cardItem)) {
    throw new Error("checkout order lines missing");
  }
  return {
    awayId: away.id,
    cachedOrder: null,
    cardItemId: cardItem.id,
    farId: far.id,
    inventoryId: pepper.inventoryId,
    mainId: main.id,
    nearId: near.id,
    outcomes: [],
    orderId: order.id,
    pepperItemId: pepperItem.id,
    scenario: 0,
    starts: [0, 0, 0],
    targets: [null, null, null],
  };
};

interface PackView {
  variants?: {
    fromPrice?: Record<string, number>;
    prices?: Record<string, number>;
    slots?: {
      id: string;
      options?: {
        surcharges?: Record<string, number>;
        variantId?: string | null;
      }[];
      quantity: number;
    }[];
  }[];
  version?: number;
}

const arrangeS1 = async (
  c: Awaited<ReturnType<typeof ready>>,
): Promise<S1Trial> => {
  const suffix = nextSuffix();
  const handleA = `shop-pack-a-${suffix}`;
  const handleB = `shop-pack-b-${suffix}`;
  const { data: storeA, error: storeAError } = await c.adminStores.stores.post({
    name: `Shop ${handleA}`,
    handle: handleA,
    locales: [LOCALE],
    defaultLocale: LOCALE,
    currency: "EUR",
  });
  if (storeAError || !storeA) {
    throw new Error(`store A failed: ${JSON.stringify(storeAError)}`);
  }
  const { data: storeB, error: storeBError } = await c.adminStores.stores.post({
    name: `Shop ${handleB}`,
    handle: handleB,
    locales: [LOCALE],
    defaultLocale: LOCALE,
    currency: "EUR",
    prices: { shareWith: storeA.id },
  });
  if (storeBError || !storeB) {
    throw new Error(`store B failed: ${JSON.stringify(storeBError)}`);
  }
  const domainA = `${handleA}.example.com`;
  await serveDomains(testDb, storeA.id, { add: [domainA] });
  const category = await createTestCategory({ testDb });
  const image = `${import.meta.dir}/../public/cumin.webp`;
  const [saltRes, pepperRes] = await Promise.all([
    c.adminProducts.products.post({
      translations: translated(`salt ${randomLowerString(10)}`),
      status: "PUBLISHED",
      categoryId: category.id,
      images: [{ position: 0, file: file(image) }],
      ...ownStock([
        {
          prices: [{ storeId: storeA.id, amount: 400 }],
          inventory: { quantity: 50 },
          attributeValueIds: [],
        },
      ]),
    }),
    c.adminProducts.products.post({
      translations: translated(`pepper ${randomLowerString(10)}`),
      status: "PUBLISHED",
      categoryId: category.id,
      images: [{ position: 0, file: file(image) }],
      ...ownStock([
        {
          prices: [{ storeId: storeA.id, amount: 800 }],
          inventory: { quantity: 50 },
          attributeValueIds: [],
        },
      ]),
    }),
  ]);
  if (saltRes.error || !saltRes.data || pepperRes.error || !pepperRes.data) {
    throw new Error("component products failed");
  }
  const saltVariantId = saltRes.data.variants[0]?.id;
  const pepperVariantId = pepperRes.data.variants[0]?.id;
  if (!(saltVariantId && pepperVariantId)) {
    throw new Error("component variants missing");
  }
  const { data: pack, error: packError } = await c.adminProducts.products.post({
    kind: "BUNDLE",
    translations: translated(`duo ${randomLowerString(10)}`),
    status: "PUBLISHED",
    images: [{ position: 0, file: file(image) }],
    variants: [
      {
        prices: [{ storeId: storeA.id, amount: 1000 }],
        names: named("duo"),
        slots: [
          {
            quantity: 1,
            options: [
              { variantId: saltVariantId },
              {
                variantId: pepperVariantId,
                surcharges: [{ storeId: storeA.id, amount: 200 }],
              },
            ],
          },
        ],
      },
    ],
  });
  if (packError || !pack) {
    throw new Error(`pack failed: ${JSON.stringify(packError)}`);
  }
  const packVariantId = pack.variants[0]?.id;
  if (!packVariantId) {
    throw new Error("pack variant missing");
  }
  const { data: packView, error: packViewError } = await c.adminProducts
    .products({ id: pack.id })
    .get({ query: { locale: LOCALE } });
  if (packViewError || !packView) {
    throw new Error(`pack read failed: ${JSON.stringify(packViewError)}`);
  }
  const view = packView as unknown as PackView;
  const pepperOption = view.variants?.[0]?.slots?.[0]?.options?.find(
    (option) => option.variantId === pepperVariantId,
  );
  if (!pepperOption) {
    throw new Error("pepper option missing");
  }
  const optionId =
    (pepperOption as unknown as { id?: string }).id ?? undefined;
  if (!optionId) {
    throw new Error("pepper option id missing");
  }
  const { data: placed, error: checkoutError, status: checkoutStatus } =
    await treaty(ordersRouter, {
      headers: {
        cookie: c.buyerCookies[1],
        [PUBLIC_ORIGIN_HEADER]: originOf(domainA),
      },
    }).orders.checkout.post({
      items: [
        {
          variantId: packVariantId,
          quantity: 1,
          selections: [{ optionId, quantity: 1 }],
        },
      ],
      shippingAddress,
      locale: LOCALE,
    });
  if (checkoutError || !placed) {
    throw new Error(
      `pack checkout failed: ${checkoutStatus} ${JSON.stringify(checkoutError)}`,
    );
  }
  await sendPaidWebhook(placed.order);
  return {
    cachedPack: null,
    orderId: placed.order.id,
    outcomes: [],
    packId: pack.id,
    packVariantId,
    pepperVariantId,
    roundPack: [null, null],
    saltVariantId,
    scenario: 1,
    starts: [0, 0],
    storeAId: storeA.id,
    storeBId: storeB.id,
  };
};

const arrangeS2 = async (
  c: Awaited<ReturnType<typeof ready>>,
): Promise<S2Trial> => {
  const suffix = nextSuffix();
  const { data: locationList, error: locationListError } =
    await c.adminLocations.locations.get();
  const main = locationList?.[0];
  if (locationListError || !main) {
    throw new Error(`locations failed: ${JSON.stringify(locationListError)}`);
  }
  const [nearRes, farRes] = await Promise.all([
    c.adminLocations.locations.post({ name: `Shelf near ${suffix}` }),
    c.adminLocations.locations.post({ name: `Shelf far ${suffix}` }),
  ]);
  if (nearRes.error || !nearRes.data || farRes.error || !farRes.data) {
    throw new Error("shelf locations failed");
  }
  const near = nearRes.data;
  const far = farRes.data;
  const [pool1Res, pool2Res] = await Promise.all([
    c.adminPools.post({
      name: `Shelf pool one ${suffix}`,
      locations: [near.id],
    }),
    c.adminPools.post({
      name: `Shelf pool two ${suffix}`,
      locations: [far.id],
    }),
  ]);
  if (pool1Res.error || !pool1Res.data || pool2Res.error || !pool2Res.data) {
    throw new Error("shelf pools failed");
  }
  const pool1 = pool1Res.data;
  const pool2 = pool2Res.data;
  const handle = `shop-shelf-${suffix}`;
  const { data: store, error: storeError } = await c.adminStores.stores.post({
    name: `Shop ${handle}`,
    handle,
    locales: [LOCALE],
    defaultLocale: LOCALE,
    currency: "EUR",
    prices: { shareWith: spiceWorldStoreId },
    stockPoolId: pool1.id,
  });
  if (storeError || !store) {
    throw new Error(`store failed: ${JSON.stringify(storeError)}`);
  }
  const first = await createTestVariant(testDb, {
    price: 1000,
    stock: 10,
    lowStockAt: 2,
  });
  const second = await createTestVariant(testDb, {
    price: 800,
    stock: 10,
    lowStockAt: 5,
  });
  const firstNear = await c.adminInventories
    .inventories({ id: first.inventoryId })
    .transfers.post({ from: main.id, to: near.id, quantity: 5 });
  if (firstNear.error) {
    throw new Error(`first near transfer failed: ${JSON.stringify(firstNear.error)}`);
  }
  const firstFar = await c.adminInventories
    .inventories({ id: first.inventoryId })
    .transfers.post({ from: main.id, to: far.id, quantity: 5 });
  if (firstFar.error) {
    throw new Error(`first far transfer failed: ${JSON.stringify(firstFar.error)}`);
  }
  const secondNear = await c.adminInventories
    .inventories({ id: second.inventoryId })
    .transfers.post({ from: main.id, to: near.id, quantity: 2 });
  if (secondNear.error) {
    throw new Error(`second near transfer failed: ${JSON.stringify(secondNear.error)}`);
  }
  const secondFar = await c.adminInventories
    .inventories({ id: second.inventoryId })
    .transfers.post({ from: main.id, to: far.id, quantity: 1 });
  if (secondFar.error) {
    throw new Error(`second far transfer failed: ${JSON.stringify(secondFar.error)}`);
  }
  return {
    farId: far.id,
    inventory1Id: first.inventoryId,
    inventory2Id: second.inventoryId,
    mainId: main.id,
    nearId: near.id,
    outcomes: [],
    pool1Id: pool1.id,
    pool2Id: pool2.id,
    product1Id: first.productId,
    product2Id: second.productId,
    scenario: 2,
    starts: [0, 0, 0],
    storeId: store.id,
  };
};

const world = host<WorldTrial, Action, Reply, WorldSnap>({
  open: async (ctx) => {
    installStubs();
    const c = await ensureReady();
    const scenario = scenarioOf(ctx.seed);
    if (scenario === 0) {
      return await arrangeS0(c);
    }
    if (scenario === 1) {
      return await arrangeS1(c);
    }
    return await arrangeS2(c);
  },
  act: async (trial, a) => {
    const c = await ensureReady();
    if (trial.scenario === 0) {
      const action = a as S0Act;
      const side = trial.starts[action.round];
      trial.starts[action.round] = side + 1;
      if (side >= 2) {
        return { code: null, status: 0 };
      }
      const frozenTarget = () => {
        const held = trial.targets[action.round];
        if (held !== null) {
          return held;
        }
        const found =
          action.round === 2
            ? trial.cachedOrder?.fulfillments.find(
                (one) => one.status === "PENDING" || one.status === "PREPARED",
              )
            : trial.cachedOrder?.fulfillments.find(
                (one) =>
                  one.locationId ===
                    (action.round === 0 ? trial.nearId : trial.farId) &&
                  one.status === "PENDING",
              );
        const id = found?.id ?? null;
        trial.targets[action.round] = id;
        return id;
      };
      if (action.round === 2) {
        const targetId = frozenTarget();
        if (side === 0) {
          const { error, status } = await c.adminOrders
            .orders({ id: trial.orderId })
            .status.patch({ status: "REFUNDED" });
          const code = problemCode(error);
          trial.outcomes.push({
            code,
            kind: "refund",
            round: action.round,
            status: Number(status),
          });
          return { code, status: Number(status) };
        }
        if (!targetId) {
          trial.outcomes.push({
            code: "NO_PARCEL",
            kind: "advance",
            round: action.round,
            status: 0,
          });
          return { code: "NO_PARCEL", status: 0 };
        }
        const { error, status } = await c.adminOrders
          .orders({ id: trial.orderId })
          .fulfillments({ fulfillmentId: targetId })
          .patch({ status: "PREPARED" });
        const code = problemCode(error);
        trial.outcomes.push({
          code,
          kind: "advance",
          round: action.round,
          status: Number(status),
        });
        return { code, status: Number(status) };
      }
      const parcelId = frozenTarget();
      if (!parcelId) {
        const kind = side === 0 ? "move" : "advance";
        trial.outcomes.push({
          code: "NO_PARCEL",
          kind,
          round: action.round,
          status: 0,
        });
        return { code: "NO_PARCEL", status: 0 };
      }
      if (side === 0) {
        const { error, status } = await c.adminOrders
          .orders({ id: trial.orderId })
          .fulfillments({ fulfillmentId: parcelId })
          .move.post({ locationId: trial.awayId });
        const code = problemCode(error);
        trial.outcomes.push({
          code,
          kind: "move",
          round: action.round,
          status: Number(status),
        });
        return { code, status: Number(status) };
      }
      const { error, status } = await c.adminOrders
        .orders({ id: trial.orderId })
        .fulfillments({ fulfillmentId: parcelId })
        .patch({ status: "PREPARED" });
      const code = problemCode(error);
      trial.outcomes.push({
        code,
        kind: "advance",
        round: action.round,
        status: Number(status),
      });
      return { code, status: Number(status) };
    }
    if (trial.scenario === 1) {
      const action = a as S1Act;
      const side = trial.starts[action.round];
      trial.starts[action.round] = side + 1;
      if (side >= 2) {
        return { code: null, status: 0 };
      }
      const pack = trial.roundPack[action.round] ?? trial.cachedPack;
      if (pack) {
        trial.roundPack[action.round] = pack;
      }
      if (!pack) {
        const kind =
          action.round === 0
            ? side === 0
              ? "price"
              : "detach"
            : side === 0
              ? "price"
              : "surcharge";
        trial.outcomes.push({
          code: "NO_PACK",
          kind,
          round: action.round,
          status: 0,
        });
        return { code: "NO_PACK", status: 0 };
      }
      if (action.round === 0 && side === 1) {
        const { error, status } = await c.adminStores
          .stores({ storeId: trial.storeBId })
          .patch({ prices: { copyFrom: trial.storeBId } });
        const code = problemCode(error);
        trial.outcomes.push({
          code,
          kind: "detach",
          round: 0,
          status: Number(status),
        });
        return { code, status: Number(status) };
      }
      if (action.round === 1 && side === 1) {
        const slots: S1ActionSlot[] = pack.slots.map((slot) => ({
          id: slot.id,
          options: slot.options.map((option) => ({
            variantId: option.variantId,
            ...(Object.keys(option.surcharges).length > 0
              ? {
                  surcharges: [
                    { amount: 250, storeId: trial.storeAId },
                    { amount: 300, storeId: trial.storeBId },
                  ],
                }
              : {}),
          })),
          quantity: slot.quantity,
        }));
        const { error, status } = await c.adminProducts
          .products({ id: trial.packId })
          .patch(
            {
              variants: {
                update: [
                  {
                    id: trial.packVariantId,
                    slots,
                  },
                ],
              },
            },
            { headers: { "x-version": pack.version } },
          );
        const code = problemCode(error);
        trial.outcomes.push({
          code,
          kind: "surcharge",
          round: 1,
          status: Number(status),
        });
        return { code, status: Number(status) };
      }
      const storeId = action.round === 0 ? trial.storeAId : trial.storeBId;
      const amount = action.round === 0 ? 1100 : 1250;
      const { error, status } = await c.adminProducts
        .products({ id: trial.packId })
        .patch(
          {
            variants: {
              update: [
                {
                  id: trial.packVariantId,
                  prices: {
                    update: [{ storeId, amount }],
                  },
                },
              ],
            },
          },
          { headers: { "x-version": pack.version } },
        );
      const code = problemCode(error);
      trial.outcomes.push({
        code,
        kind: "price",
        round: action.round,
        status: Number(status),
      });
      return { code, status: Number(status) };
    }
    const action = a as S2Act;
    const side = trial.starts[action.round];
    trial.starts[action.round] = side + 1;
    if (side >= 2) {
      return { code: null, status: 0 };
    }
    if (action.round === 0 && side === 0) {
      const { error, status } = await c.adminPools({
        stockPoolId: trial.pool1Id,
      }).patch({ locations: [trial.nearId, trial.farId] });
      const code = problemCode(error);
      trial.outcomes.push({
        code,
        kind: "poolLocations",
        round: 0,
        status: Number(status),
      });
      return { code, status: Number(status) };
    }
    if (action.round === 0 && side === 1) {
      const { error, status } = await c.adminInventories
        .inventories({ id: trial.inventory1Id })
        .patch({ adjust: -1, locationId: trial.farId });
      const code = problemCode(error);
      trial.outcomes.push({
        code,
        kind: "adjust",
        round: 0,
        status: Number(status),
      });
      return { code, status: Number(status) };
    }
    if (action.round === 1 && side === 0) {
      const { error, status } = await c.adminInventories
        .inventories({ id: trial.inventory1Id })
        .transfers.post({
          from: trial.farId,
          to: trial.nearId,
          quantity: 1,
        });
      const code = problemCode(error);
      trial.outcomes.push({
        code,
        kind: "transfer",
        round: 1,
        status: Number(status),
      });
      return { code, status: Number(status) };
    }
    if (action.round === 1 && side === 1) {
      const { error, status } = await c.adminStores
        .stores({ storeId: trial.storeId })
        .patch({ stockPoolId: trial.pool2Id });
      const code = problemCode(error);
      trial.outcomes.push({
        code,
        kind: "storePool",
        round: 1,
        status: Number(status),
      });
      return { code, status: Number(status) };
    }
    if (action.round === 2 && side === 0) {
      const { error, status } = await c.adminPools({
        stockPoolId: trial.pool2Id,
      }).patch({ locations: [trial.farId, trial.nearId] });
      const code = problemCode(error);
      trial.outcomes.push({
        code,
        kind: "poolLocations",
        round: 2,
        status: Number(status),
      });
      return { code, status: Number(status) };
    }
    const { error, status } = await c.adminStores
      .stores({ storeId: trial.storeId })
      .patch({ prices: { copyFrom: trial.storeId } });
    const code = problemCode(error);
    trial.outcomes.push({
      code,
      kind: "storePrices",
      round: 2,
      status: Number(status),
    });
    return { code, status: Number(status) };
  },
  observe: async (trial) => {
    const c = await ensureReady();
    if (trial.scenario === 0) {
      const [{ data: orderView }, { data: levelRows }, drifts] =
        await Promise.all([
          c.adminOrders.orders({ id: trial.orderId }).get(),
          c.adminInventories.inventories({ id: trial.inventoryId }).levels.get(),
          stringDrifts(),
        ]);
      const order: S0OrderSnap | null = orderView
        ? {
            fulfillments: orderView.fulfillments.map((parcel) => ({
              id: parcel.id,
              items: parcel.items.map(({ orderItemId, quantity }) => ({
                orderItemId,
                quantity: quantity ?? null,
              })),
              locationId: parcel.location?.id ?? null,
              status: parcel.status,
            })),
            id: orderView.id,
            shipping: orderView.shipping ?? null,
            status: orderView.status,
          }
        : null;
      trial.cachedOrder = order;
      return {
        awayId: trial.awayId,
        cardItemId: trial.cardItemId,
        drifts,
        farId: trial.farId,
        levels: (levelRows ?? [])
          .map(({ locationId, onHand, reserved }) => ({
            locationId,
            onHand,
            reserved,
          }))
          .toSorted((a, b) => a.locationId.localeCompare(b.locationId)),
        mainId: trial.mainId,
        nearId: trial.nearId,
        order,
        outcomes: trial.outcomes.map((outcome) => ({ ...outcome })),
        pepperItemId: trial.pepperItemId,
        scenario: 0,
      };
    }
    if (trial.scenario === 1) {
      const [
        { data: packData },
        { data: storeA },
        { data: storeB },
        { data: orderView },
        drifts,
      ] = await Promise.all([
        c.adminProducts
          .products({ id: trial.packId })
          .get({ query: { locale: LOCALE } }),
        c.adminStores.stores({ storeId: trial.storeAId }).get(),
        c.adminStores.stores({ storeId: trial.storeBId }).get(),
        c.adminOrders.orders({ id: trial.orderId }).get(),
        stringDrifts(),
      ]);
      const view = packData as unknown as PackView | null | undefined;
      const variant = view?.variants?.[0];
      if (!variant) {
        throw new Error("pack view missing");
      }
      const pack: S1PackSnap = {
        fromPrice: sortedRecord(variant.fromPrice ?? {}),
        prices: sortedRecord(variant.prices ?? {}),
        slots: (variant.slots ?? []).map((slot) => ({
          id: slot.id,
          options: (slot.options ?? []).flatMap((option) =>
            option.variantId
              ? [
                  {
                    surcharges: sortedRecord(option.surcharges ?? {}),
                    variantId: option.variantId,
                  },
                ]
              : [],
          ),
          quantity: slot.quantity,
        })),
        version: view.version ?? 0,
      };
      const order: S1OrderSnap | null = orderView
        ? {
            items: orderView.items.map(
              ({ quantity, totalPrice, unitPrice, variantId }) => ({
                quantity,
                totalPrice,
                unitPrice,
                variantId: variantId ?? null,
              }),
            ),
            status: orderView.status,
          }
        : null;
      trial.cachedPack = pack;
      return {
        drifts,
        order,
        outcomes: trial.outcomes.map((outcome) => ({ ...outcome })),
        pack,
        packVariantId: trial.packVariantId,
        pepperVariantId: trial.pepperVariantId,
        saltVariantId: trial.saltVariantId,
        scenario: 1,
        storeAId: trial.storeAId,
        storeBId: trial.storeBId,
        stores: {
          a: { shares: (storeA?.sharesPricesWith ?? []).toSorted() },
          b: { shares: (storeB?.sharesPricesWith ?? []).toSorted() },
        },
      };
    }
    const [
      { data: productRows },
      { data: storeView },
      { data: stockOne },
      { data: stockTwo },
      drifts,
    ] = await Promise.all([
      c.adminProducts.products.get({
        query: {
          locale: LOCALE,
          storeId: trial.storeId,
          ids: [trial.product1Id, trial.product2Id],
          take: 10,
        },
      }),
      c.adminStores.stores({ storeId: trial.storeId }).get(),
      c.adminInventories.inventories({ id: trial.inventory1Id }).get(),
      c.adminInventories.inventories({ id: trial.inventory2Id }).get(),
      stringDrifts(),
    ]);
    const figureOf = (productId: string): S2Figure => {
      const row = (productRows ?? []).find(({ id }) => id === productId);
      return {
        stockState: row?.stockState ?? "MISSING",
        totalStock: row?.totalStock ?? null,
      };
    };
    return {
      drifts,
      farId: trial.farId,
      inventory1Id: trial.inventory1Id,
      inventory2Id: trial.inventory2Id,
      mainId: trial.mainId,
      nearId: trial.nearId,
      outcomes: trial.outcomes.map((outcome) => ({ ...outcome })),
      pool1Id: trial.pool1Id,
      pool2Id: trial.pool2Id,
      product1Id: trial.product1Id,
      product2Id: trial.product2Id,
      products: {
        one: figureOf(trial.product1Id),
        two: figureOf(trial.product2Id),
      },
      scenario: 2,
      stockPoolId: storeView?.stockPoolId ?? "MISSING",
      storeId: trial.storeId,
      storeShares: (storeView?.sharesPricesWith ?? []).toSorted(),
      stocks: {
        one: {
          available: stockOne?.quantity ?? -1,
          reserved: stockOne?.reserved ?? -1,
        },
        two: {
          available: stockTwo?.quantity ?? -1,
          reserved: stockTwo?.reserved ?? -1,
        },
      },
    };
  },
  close: () => {},
});

const raceChoices = (
  scenario: "s0" | "s1" | "s2",
  outcomes: number,
  maxRound: number,
): Choice<Action>[] => {
  const round = Math.floor(outcomes / 2);
  if (round > maxRound) {
    return [];
  }
  const remaining = outcomes % 2 === 0 ? 2 : 1;
  const action: Action =
    scenario === "s0"
      ? { op: "race", round: round as 0 | 1 | 2, s: "s0" }
      : scenario === "s1"
        ? { op: "race", round: round as 0 | 1, s: "s1" }
        : { op: "race", round: round as 0 | 1 | 2, s: "s2" };
  return Array.from({ length: remaining }, () => choice<Action>(action));
};

const choicesS0 = (s: S0Snap): Choice<Action>[] =>
  raceChoices("s0", s.outcomes.length, 2);

const choicesS1 = (s: S1Snap): Choice<Action>[] =>
  raceChoices("s1", s.outcomes.length, 1);

const choicesS2 = (s: S2Snap): Choice<Action>[] =>
  raceChoices("s2", s.outcomes.length, 2);

const parcelQuantity = (parcel: S0ParcelSnap, orderItemId: string) =>
  parcel.items
    .filter((item) => item.orderItemId === orderItemId)
    .reduce((sum, item) => sum + (item.quantity ?? 0), 0);

const checkS0 = (s: S0Snap) => {
  assertDrifts("s0", s.drifts);
  for (const outcome of s.outcomes) {
    if (outcome.kind === "move" || outcome.kind === "refund") {
      assert(
        outcome.status === 200,
        `s0-${outcome.kind}-result`,
        `${outcome.kind} ${outcome.status} ${outcome.code ?? ""}`,
      );
    } else if (outcome.round === 2) {
      assert(
        outcome.status === 200 ||
          (outcome.status === 409 && outcome.code === "ORDER_NOT_PAID"),
        "s0-advance-refund-result",
        `advance ${outcome.status} ${outcome.code ?? ""}`,
      );
    } else {
      assert(
        outcome.status === 200 ||
          (outcome.status === 404 &&
            outcome.code === "FULFILLMENT_NOT_FOUND"),
        "s0-advance-move-result",
        `advance ${outcome.status} ${outcome.code ?? ""}`,
      );
    }
  }
  for (const level of s.levels) {
    assert(
      level.onHand >= 0 && level.reserved >= 0,
      "s0-levels-non-negative",
      JSON.stringify(level),
    );
    assert(
      level.reserved <= level.onHand,
      "s0-levels-reserved-within-on-hand",
      JSON.stringify(level),
    );
  }
  const order = s.order;
  assert(order !== null, "s0-order-present", "order missing");
  if (!order) {
    return;
  }
  assert(
    order.status === "PAID" || order.status === "REFUNDED",
    "s0-order-status-known",
    `status ${order.status}`,
  );
  assert(
    order.fulfillments.length > 0,
    "s0-order-has-parcels",
    "no parcels",
  );
  const pendingAt = new Map<string, number>();
  for (const parcel of order.fulfillments) {
    assert(
      ["PENDING", "PREPARED", "SHIPPED", "DELIVERED", "CANCELLED"].includes(
        parcel.status,
      ),
      "s0-parcel-status-known",
      `status ${parcel.status}`,
    );
    assert(
      parcel.locationId !== null,
      "s0-parcel-has-location",
      parcel.id,
    );
    assert(
      parcel.items.length > 0,
      "s0-parcel-not-empty",
      `parcel ${parcel.id}`,
    );
    if (parcel.status === "PENDING" && parcel.locationId) {
      const count = (pendingAt.get(parcel.locationId) ?? 0) + 1;
      pendingAt.set(parcel.locationId, count);
      assert(
        count <= 1,
        "s0-one-pending-parcel-per-location",
        `location ${parcel.locationId} has ${count}`,
      );
    }
  }
  const parcelAt = (locationId: string) =>
    order.fulfillments.find((parcel) => parcel.locationId === locationId);
  if (s.outcomes.length === 0) {
    assert(
      order.status === "PAID" && order.shipping === "PENDING",
      "s0-initial-status",
      `status ${order.status} shipping ${order.shipping}`,
    );
    assert(
      order.fulfillments.length === 2,
      "s0-initial-two-parcels",
      `parcels ${order.fulfillments.length}`,
    );
    const near = parcelAt(s.nearId);
    const far = parcelAt(s.farId);
    assert(
      near !== undefined && near.status === "PENDING",
      "s0-initial-near-parcel",
      JSON.stringify(near),
    );
    assert(
      far !== undefined && far.status === "PENDING",
      "s0-initial-far-parcel",
      JSON.stringify(far),
    );
    if (near) {
      assert(
        parcelQuantity(near, s.pepperItemId) === 2,
        "s0-initial-near-pepper",
        `${parcelQuantity(near, s.pepperItemId)}`,
      );
      assert(
        parcelQuantity(near, s.cardItemId) === 4,
        "s0-initial-near-card",
        `${parcelQuantity(near, s.cardItemId)}`,
      );
    }
    if (far) {
      assert(
        parcelQuantity(far, s.pepperItemId) === 1,
        "s0-initial-far-pepper",
        `${parcelQuantity(far, s.pepperItemId)}`,
      );
    }
    return;
  }
  if (s.outcomes.length === 2) {
    assert(
      order.status === "PAID" && order.shipping === "PENDING",
      "s0-round0-status",
      `status ${order.status} shipping ${order.shipping}`,
    );
    assert(
      order.fulfillments.length === 2,
      "s0-round0-two-parcels",
      `parcels ${order.fulfillments.length}`,
    );
    const away = parcelAt(s.awayId);
    const far = parcelAt(s.farId);
    assert(
      away !== undefined && away.status === "PENDING",
      "s0-round0-away-parcel",
      JSON.stringify(away),
    );
    assert(
      far !== undefined && far.status === "PENDING",
      "s0-round0-far-parcel",
      JSON.stringify(far),
    );
    if (away) {
      assert(
        parcelQuantity(away, s.pepperItemId) === 2,
        "s0-round0-away-pepper",
        `${parcelQuantity(away, s.pepperItemId)}`,
      );
      assert(
        parcelQuantity(away, s.cardItemId) === 4,
        "s0-round0-away-card",
        `${parcelQuantity(away, s.cardItemId)}`,
      );
    }
    if (far) {
      assert(
        parcelQuantity(far, s.pepperItemId) === 1,
        "s0-round0-far-pepper",
        `${parcelQuantity(far, s.pepperItemId)}`,
      );
    }
    return;
  }
  if (s.outcomes.length === 4) {
    assert(
      order.status === "PAID" && order.shipping === "PENDING",
      "s0-round1-status",
      `status ${order.status} shipping ${order.shipping}`,
    );
    assert(
      order.fulfillments.length === 1,
      "s0-round1-one-parcel",
      `parcels ${order.fulfillments.length}`,
    );
    const away = parcelAt(s.awayId);
    assert(
      away !== undefined && away.status === "PENDING",
      "s0-round1-away-parcel",
      JSON.stringify(away),
    );
    if (away) {
      assert(
        parcelQuantity(away, s.pepperItemId) === 3,
        "s0-round1-away-pepper",
        `${parcelQuantity(away, s.pepperItemId)}`,
      );
      assert(
        parcelQuantity(away, s.cardItemId) === 4,
        "s0-round1-away-card",
        `${parcelQuantity(away, s.cardItemId)}`,
      );
    }
    return;
  }
  if (s.outcomes.length === 6) {
    assert(
      order.status === "REFUNDED",
      "s0-final-status",
      `status ${order.status}`,
    );
    assert(
      order.fulfillments.length === 1,
      "s0-final-one-parcel",
      `parcels ${order.fulfillments.length}`,
    );
    const away = parcelAt(s.awayId);
    assert(
      away !== undefined && away.status === "CANCELLED",
      "s0-final-away-parcel",
      JSON.stringify(away),
    );
    if (away) {
      assert(
        parcelQuantity(away, s.pepperItemId) === 3,
        "s0-final-away-pepper",
        `${parcelQuantity(away, s.pepperItemId)}`,
      );
      assert(
        parcelQuantity(away, s.cardItemId) === 4,
        "s0-final-away-card",
        `${parcelQuantity(away, s.cardItemId)}`,
      );
    }
    const expected = [
      { id: s.mainId, onHand: 4, reserved: 0 },
      { id: s.nearId, onHand: 2, reserved: 0 },
      { id: s.farId, onHand: 1, reserved: 0 },
      { id: s.awayId, onHand: 3, reserved: 0 },
    ];
    for (const row of expected) {
      const level = s.levels.find(({ locationId }) => locationId === row.id);
      assert(
        level !== undefined &&
          level.onHand === row.onHand &&
          level.reserved === row.reserved,
        "s0-final-levels-restored",
        `${row.id}: ${JSON.stringify(level)}`,
      );
    }
  }
};

const optionOf = (s: S1Snap, variantId: string) =>
  s.pack.slots
    .flatMap((slot) => slot.options)
    .find((option) => option.variantId === variantId);

const checkS1 = (s: S1Snap) => {
  assertDrifts("s1", s.drifts);
  const order = s.order;
  assert(order !== null, "s1-order-present", "order missing");
  if (order) {
    assert(order.status === "PAID", "s1-order-paid", `status ${order.status}`);
    assert(
      order.items.length === 1,
      "s1-order-one-line",
      `items ${order.items.length}`,
    );
    const line = order.items[0];
    assert(
      line !== undefined &&
        line.variantId === s.packVariantId &&
        line.quantity === 1 &&
        line.unitPrice === 1200 &&
        line.totalPrice === 1200,
      "s1-order-snapshot-frozen",
      JSON.stringify(line),
    );
  }
  for (const outcome of s.outcomes) {
    if (outcome.kind === "detach") {
      assert(
        outcome.status === 200,
        "s1-detach-result",
        `detach ${outcome.status} ${outcome.code ?? ""}`,
      );
    } else {
      assert(
        outcome.status === 200 ||
          (outcome.status === 409 && outcome.code === "VERSION_CONFLICT"),
        `s1-${outcome.kind}-result`,
        `${outcome.kind} ${outcome.status} ${outcome.code ?? ""}`,
      );
    }
  }
  assert(
    Object.keys(s.pack.prices).length === 2,
    "s1-two-store-prices",
    `prices ${JSON.stringify(s.pack.prices)}`,
  );
  const salt = optionOf(s, s.saltVariantId);
  const pepper = optionOf(s, s.pepperVariantId);
  assert(salt !== undefined, "s1-salt-option-present", "salt missing");
  assert(pepper !== undefined, "s1-pepper-option-present", "pepper missing");
  if (salt) {
    assert(
      Object.keys(salt.surcharges).length === 0,
      "s1-salt-no-surcharge",
      JSON.stringify(salt.surcharges),
    );
  }
  const round0 = (kind: S1Outcome["kind"]) =>
    s.outcomes.find(
      (outcome) => outcome.round === 0 && outcome.kind === kind,
    );
  const round1 = (kind: S1Outcome["kind"]) =>
    s.outcomes.find(
      (outcome) => outcome.round === 1 && outcome.kind === kind,
    );
  if (s.outcomes.length === 0) {
    for (const storeId of [s.storeAId, s.storeBId]) {
      assert(
        s.pack.prices[storeId] === 1000,
        "s1-initial-price",
        `${storeId}: ${s.pack.prices[storeId]}`,
      );
      assert(
        s.pack.fromPrice[storeId] === 1000,
        "s1-initial-from-price",
        `${storeId}: ${s.pack.fromPrice[storeId]}`,
      );
    }
    if (pepper) {
      assert(
        pepper.surcharges[s.storeAId] === 200 &&
          pepper.surcharges[s.storeBId] === 200,
        "s1-initial-surcharge",
        JSON.stringify(pepper.surcharges),
      );
    }
    assert(
      s.stores.a.shares.length === 1 &&
        s.stores.a.shares[0] === s.storeBId,
      "s1-initial-a-shares",
      JSON.stringify(s.stores.a.shares),
    );
    assert(
      s.stores.b.shares.length === 1 &&
        s.stores.b.shares[0] === s.storeAId,
      "s1-initial-b-shares",
      JSON.stringify(s.stores.b.shares),
    );
    return;
  }
  if (s.outcomes.length >= 2) {
    const price0 = round0("price");
    const detach0 = round0("detach");
    assert(detach0 !== undefined, "s1-detach-missing", "no detach outcome");
    assert(
      detach0?.status === 200,
      "s1-detach-round0-ok",
      `${detach0?.status} ${detach0?.code ?? ""}`,
    );
    assert(price0 !== undefined, "s1-price0-missing", "no round0 price");
    if (price0?.status === 409) {
      assert(
        price0.code === "VERSION_CONFLICT",
        "s1-price0-conflict-code",
        `${price0.code ?? ""}`,
      );
    }
    const expectedPrice = price0?.status === 200 ? 1100 : 1000;
    assert(
      s.stores.a.shares.length === 0,
      "s1-round0-a-alone",
      JSON.stringify(s.stores.a.shares),
    );
    assert(
      s.stores.b.shares.length === 0,
      "s1-round0-b-alone",
      JSON.stringify(s.stores.b.shares),
    );
    if (s.outcomes.length === 2) {
      for (const storeId of [s.storeAId, s.storeBId]) {
        assert(
          s.pack.prices[storeId] === expectedPrice,
          "s1-round0-price",
          `${storeId}: ${s.pack.prices[storeId]}, expected ${expectedPrice}`,
        );
        assert(
          s.pack.fromPrice[storeId] === expectedPrice,
          "s1-round0-from-price",
          `${storeId}: ${s.pack.fromPrice[storeId]}, expected ${expectedPrice}`,
        );
      }
      if (pepper) {
        assert(
          pepper.surcharges[s.storeAId] === 200 &&
            pepper.surcharges[s.storeBId] === 200,
          "s1-round0-surcharge",
          JSON.stringify(pepper.surcharges),
        );
      }
      return;
    }
    if (s.outcomes.length >= 3) {
      const price1 = round1("price");
      const surcharge1 = round1("surcharge");
      if (!(price1 && surcharge1)) {
        return;
      }
      assert(
        price1.status === 200 ||
          (price1.status === 409 && price1.code === "VERSION_CONFLICT"),
        "s1-price1-status",
        `${price1.status} ${price1.code ?? ""}`,
      );
      assert(
        surcharge1.status === 200 ||
          (surcharge1.status === 409 &&
            surcharge1.code === "VERSION_CONFLICT"),
        "s1-surcharge1-status",
        `${surcharge1.status} ${surcharge1.code ?? ""}`,
      );
      const surchargeWin = surcharge1.status === 200;
      assert(
        (price1.status === 200) !== surchargeWin,
        "s1-round1-one-winner",
        `price ${price1.status}, surcharge ${surcharge1.status}`,
      );
      if (surchargeWin) {
        assert(
          price1.status === 409 && price1.code === "VERSION_CONFLICT",
          "s1-round1-price-conflict",
          `${price1.status} ${price1.code ?? ""}`,
        );
        assert(
          s.pack.prices[s.storeAId] === expectedPrice &&
            s.pack.prices[s.storeBId] === expectedPrice,
          "s1-round1-surcharge-keeps-prices",
          JSON.stringify(s.pack.prices),
        );
        assert(
          s.pack.fromPrice[s.storeAId] === expectedPrice &&
            s.pack.fromPrice[s.storeBId] === expectedPrice,
          "s1-round1-surcharge-keeps-from-prices",
          JSON.stringify(s.pack.fromPrice),
        );
        if (pepper) {
          assert(
            pepper.surcharges[s.storeAId] === 250 &&
              pepper.surcharges[s.storeBId] === 300,
            "s1-round1-surcharge-values",
            JSON.stringify(pepper.surcharges),
          );
        }
        return;
      }
      assert(
        surcharge1.status === 409 && surcharge1.code === "VERSION_CONFLICT",
        "s1-round1-surcharge-conflict",
        `${surcharge1.status} ${surcharge1.code ?? ""}`,
      );
      assert(
        s.pack.prices[s.storeBId] === 1250,
        "s1-round1-b-price",
        `${s.pack.prices[s.storeBId]}`,
      );
      assert(
        s.pack.prices[s.storeAId] === expectedPrice,
        "s1-round1-a-price",
        `${s.pack.prices[s.storeAId]}, expected ${expectedPrice}`,
      );
      assert(
        s.pack.fromPrice[s.storeBId] === 1250 &&
          s.pack.fromPrice[s.storeAId] === expectedPrice,
        "s1-round1-from-prices",
        JSON.stringify(s.pack.fromPrice),
      );
      if (pepper) {
        assert(
          pepper.surcharges[s.storeAId] === 200 &&
            pepper.surcharges[s.storeBId] === 200,
          "s1-round1-surcharge-kept",
          JSON.stringify(pepper.surcharges),
        );
      }
    }
  }
};

const worked = (
  s: S2Snap,
  kind: S2Outcome["kind"],
  round: 0 | 1 | 2,
) =>
  s.outcomes.some(
    (outcome) =>
      outcome.kind === kind &&
      outcome.round === round &&
      outcome.status === 200,
  );

const stateOfStock = (total: number, lowStockAt: number) =>
  total <= 0 ? "out" : total <= lowStockAt ? "low" : "in";

const checkS2 = (s: S2Snap) => {
  assertDrifts("s2", s.drifts);
  for (const outcome of s.outcomes) {
    assert(
      outcome.status === 200,
      "s2-action-ok",
      `${outcome.kind} round ${outcome.round}: ${outcome.status} ${outcome.code ?? ""}`,
    );
  }
  const adjustDone = worked(s, "adjust", 0);
  const transferDone = worked(s, "transfer", 1);
  const pool1Done = worked(s, "poolLocations", 0);
  const pool2Done = worked(s, "poolLocations", 2);
  const storePoolDone = worked(s, "storePool", 1);
  const storePricesDone = worked(s, "storePrices", 2);
  const firstNear = transferDone ? 6 : 5;
  const firstFar = adjustDone
    ? transferDone
      ? 3
      : 4
    : transferDone
      ? 4
      : 5;
  const pool1Locations = pool1Done ? [s.nearId, s.farId] : [s.nearId];
  const pool2Locations = pool2Done ? [s.farId, s.nearId] : [s.farId];
  const expectedPool = storePoolDone ? s.pool2Id : s.pool1Id;
  const locations = expectedPool === s.pool2Id ? pool2Locations : pool1Locations;
  const firstTotal =
    (locations.includes(s.nearId) ? firstNear : 0) +
    (locations.includes(s.farId) ? firstFar : 0);
  const secondTotal =
    (locations.includes(s.nearId) ? 2 : 0) +
    (locations.includes(s.farId) ? 1 : 0);
  assert(
    s.stockPoolId === expectedPool,
    "s2-store-stock-pool",
    `store pool ${s.stockPoolId}, expected ${expectedPool}`,
  );
  assert(
    s.products.one.stockState === stateOfStock(firstTotal, 2),
    "s2-product-one-state",
    `state ${s.products.one.stockState}, total ${firstTotal}`,
  );
  assert(
    s.products.one.totalStock === firstTotal,
    "s2-product-one-total",
    `total ${s.products.one.totalStock}, expected ${firstTotal}`,
  );
  assert(
    s.products.two.stockState === stateOfStock(secondTotal, 5),
    "s2-product-two-state",
    `state ${s.products.two.stockState}, total ${secondTotal}`,
  );
  assert(
    s.products.two.totalStock === secondTotal,
    "s2-product-two-total",
    `total ${s.products.two.totalStock}, expected ${secondTotal}`,
  );
  for (const [key, stock] of [
    ["one", s.stocks.one],
    ["two", s.stocks.two],
  ] as const) {
    assert(
      stock.available >= 0 && stock.reserved >= 0,
      `s2-stock-${key}-non-negative`,
      JSON.stringify(stock),
    );
    assert(
      stock.reserved === 0,
      `s2-stock-${key}-unreserved`,
      `reserved ${stock.reserved}`,
    );
  }
  assert(
    s.stocks.one.available === (adjustDone ? 9 : 10),
    "s2-stock-one-available",
    `available ${s.stocks.one.available}`,
  );
  assert(
    s.stocks.two.available === 10,
    "s2-stock-two-available",
    `available ${s.stocks.two.available}`,
  );
  if (storePricesDone) {
    assert(
      s.storeShares.length === 0,
      "s2-store-shares-alone",
      JSON.stringify(s.storeShares),
    );
  } else {
    assert(
      s.storeShares.includes(spiceWorldStoreId),
      "s2-store-shares-spice-world",
      JSON.stringify(s.storeShares),
    );
  }
};

export default test<Action, {}, { world: typeof world }>({
  id: "new-drift-races",
  description:
    "Concurrent parcel moves, fulfilments and refunds, pack choice price and surcharge edits with store price copies, and store pool, shelf and stock changes leave every new derived row and drift helper exact.",
  maxSteps: 14,
  concurrency: 2,
  hosts: { world },
  cover: { parcels: 0, packPrices: 0, storeStock: 0 },
  state: () => ({}),
  choices(w): Choice<Action>[] {
    const scenario = scenarioOf(w.seed);
    const s = w.snapshots.world;
    if (s.scenario !== scenario) {
      return [];
    }
    if (s.scenario === 0) {
      return choicesS0(s);
    }
    if (s.scenario === 1) {
      return choicesS1(s);
    }
    return choicesS2(s);
  },
  act(w, a) {
    w.hosts.world.send(a);
  },
  check(w) {
    const s = w.snapshots.world;
    if (s.scenario === 0) {
      w.collect("parcels");
      checkS0(s);
    } else if (s.scenario === 1) {
      w.collect("packPrices");
      checkS1(s);
    } else {
      w.collect("storeStock");
      checkS2(s);
    }
  },
});
