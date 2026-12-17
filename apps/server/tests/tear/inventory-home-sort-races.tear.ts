import type { Choice } from "@anomaly/tear/mbt";

import { testDb } from "../tear/harness";
import { installStubs } from "../tear/stubs";

const mbt = await import("@anomaly/tear/mbt");
const { choice, host, test } = mbt;
const assert: typeof mbt.assert = mbt.assert;

const { treaty } = await import("@elysia/eden");
const { inventoryRouter } = await import("@rechop/server/modules/inventories");
const {
  locationRouter,
  stockPoolRouter,
} = await import("@rechop/server/modules/locations");
const { ordersRouter } = await import("@rechop/server/modules/orders");
const { productsRouter } = await import("@rechop/server/modules/products");
const { storeRouter } = await import("@rechop/server/modules/stores");
const { PUBLIC_ORIGIN_HEADER } = await import("@rechop/server/client");
const { originOf } = await import("@rechop/server/lib/hosts/origins");
const authPlugin = await import("@rechop/server/plugins/auth.plugin");
const { stripeClient } = await import("@rechop/server/lib/stripe");
const {
  createMember,
  createSession,
  createSessionCookie,
  createTestCategory,
  file,
  LOCALE,
  mockStripe,
  mockUtapi,
  shippingAddress,
  translated,
} = await import("../utils/helper");
const { serveDomains } = await import("../utils/stores");
const {
  allocationDrift,
  bundleStockDrift,
  fulfillmentDrift,
  levelDrift,
  listingDrift,
  orderNumberDrift,
  reservedDrift,
  storeStockDrift,
  usageDrift,
} = await import("../utils/drift");
const { spiceWorldStoreId } = await import("../tear/harness");

await mockStripe();
await mockUtapi();

const cumin = `${import.meta.dir}/../public/cumin.webp`;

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

const compareText = (a: string, b: string) =>
  a < b ? -1 : a > b ? 1 : 0;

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

const stateOf = (
  left: number,
  lowStockAt: number,
  maxPerUnit: number | null,
): "in" | "low" | "out" => {
  if (left < 1) {
    return "out";
  }
  if (left <= lowStockAt || left < (maxPerUnit ?? 0)) {
    return "low";
  }
  return "in";
};

const urgencyOf = (state: string) =>
  state === "out" ? 0 : state === "low" ? 1 : 2;

const levelOf = (left: number, lowStockAt: number, maxPerUnit: number | null) =>
  left / Math.max(lowStockAt, (maxPerUnit ?? 0) - 1, 1);

interface InventoryRow {
  dimension: string;
  id: string;
  lowStockAt: number;
  maxPerUnit: number | null;
  name: string;
  productId: string | null;
  productImg: string | null;
  productName: string | null;
  productSlug: string | null;
  quantity: number;
  reserved: number;
  selling: boolean;
  state: "in" | "low" | "out";
  usedBy: { products: number; variants: number };
}

interface InventoryLike {
  dimension: string;
  id: string;
  lowStockAt: number;
  maxPerUnit: number | null;
  name: string;
  productId: string | null;
  productImg: string | null;
  productName: string | null;
  productSlug: string | null;
  quantity: number;
  reserved: number;
  selling: boolean;
  state: "in" | "low" | "out";
  usedBy: { products: number; variants: number };
}

const inventoryRow = (row: InventoryLike): InventoryRow => ({
  id: row.id,
  productId: row.productId,
  productName: row.productName,
  productSlug: row.productSlug,
  productImg: row.productImg,
  name: row.name,
  dimension: row.dimension,
  quantity: row.quantity,
  reserved: row.reserved,
  lowStockAt: row.lowStockAt,
  maxPerUnit: row.maxPerUnit,
  state: row.state,
  selling: row.selling,
  usedBy: {
    products: row.usedBy.products,
    variants: row.usedBy.variants,
  },
});

interface FacetsSnap {
  openOrders: number;
  owner: { shared: number; product: number };
  reserved: number;
  restock: { out: number; low: number };
  sale: { selling: number; idle: number };
  state: { all: number; out: number; low: number };
  unused: number;
}

const facetsSnap = (
  data:
    | {
        state: { all: number; out: number; low: number };
        owner: { shared: number; product: number };
        sale: { selling: number; idle: number };
        restock: { out: number; low: number };
        reserved: number;
        unused: number;
        openOrders: number;
      }
    | null
    | undefined,
): FacetsSnap =>
  data
    ? {
        state: { ...data.state },
        owner: { ...data.owner },
        sale: { ...data.sale },
        restock: { ...data.restock },
        reserved: data.reserved,
        unused: data.unused,
        openOrders: data.openOrders,
      }
    : {
        state: { all: -1, out: -1, low: -1 },
        owner: { shared: -1, product: -1 },
        sale: { selling: -1, idle: -1 },
        restock: { out: -1, low: -1 },
        reserved: -1,
        unused: -1,
        openOrders: -1,
      };

interface CountedSnap {
  count: number;
  more: boolean;
}

const countedSnap = (
  value: { count: number; more: boolean } | null | undefined,
): CountedSnap => ({
  count: value?.count ?? -1,
  more: value?.more ?? false,
});

interface LevelSnap {
  locationId: string;
  locationName: string;
  onHand: number;
  quantity: number;
  reserved: number;
}

interface LevelLike {
  locationId: string;
  locationName: string;
  onHand: number;
  quantity: number;
  reserved: number;
}

const levelRows = (
  data: readonly LevelLike[] | null | undefined,
): LevelSnap[] | null =>
  data
    ? data.map(({ locationId, locationName, onHand, reserved, quantity }) => ({
        locationId,
        locationName,
        onHand,
        reserved,
        quantity,
      }))
    : null;

interface StockLevelsSnap {
  id: string;
  levels: LevelSnap[] | null;
}

interface ProductRowSnap {
  id: string;
  stockDimension: string | null;
  stockState: "in" | "low" | "out" | null;
  totalStock: number | null;
}

interface ProductLike {
  id: string;
  stockDimension: string | null;
  stockState: "in" | "low" | "out" | null;
  totalStock: number | null;
}

const productRow = (row: ProductLike): ProductRowSnap => ({
  id: row.id,
  stockState: row.stockState,
  totalStock: row.totalStock,
  stockDimension: row.stockDimension,
});

interface ProductFacetsSnap {
  category: Record<string, CountedSnap>;
  kind: { ALL: CountedSnap; SINGLE: CountedSnap; BUNDLE: CountedSnap };
  preparing: boolean;
  stats: {
    all: CountedSnap;
    published: CountedSnap;
    draft: CountedSnap;
    low: CountedSnap;
    out: CountedSnap;
  };
  status: {
    ALL: CountedSnap;
    PUBLISHED: CountedSnap;
    DRAFT: CountedSnap;
    ARCHIVED: CountedSnap;
  };
  stock: { low: CountedSnap; out: CountedSnap; untracked: CountedSnap };
}

interface ProductFacetsLike {
  category: Record<string, CountedSnap>;
  kind: { ALL: CountedSnap; SINGLE: CountedSnap; BUNDLE: CountedSnap };
  preparing: boolean;
  stats: {
    all: CountedSnap;
    published: CountedSnap;
    draft: CountedSnap;
    low: CountedSnap;
    out: CountedSnap;
  };
  status: {
    ALL: CountedSnap;
    PUBLISHED: CountedSnap;
    DRAFT: CountedSnap;
    ARCHIVED: CountedSnap;
  };
  stock: { low: CountedSnap; out: CountedSnap; untracked: CountedSnap };
}

const facetsOfProducts = (
  data: ProductFacetsLike | null | undefined,
): ProductFacetsSnap =>
  data
    ? {
        status: {
          ALL: countedSnap(data.status.ALL),
          PUBLISHED: countedSnap(data.status.PUBLISHED),
          DRAFT: countedSnap(data.status.DRAFT),
          ARCHIVED: countedSnap(data.status.ARCHIVED),
        },
        kind: {
          ALL: countedSnap(data.kind.ALL),
          SINGLE: countedSnap(data.kind.SINGLE),
          BUNDLE: countedSnap(data.kind.BUNDLE),
        },
        stock: {
          low: countedSnap(data.stock.low),
          out: countedSnap(data.stock.out),
          untracked: countedSnap(data.stock.untracked),
        },
        stats: {
          all: countedSnap(data.stats.all),
          published: countedSnap(data.stats.published),
          draft: countedSnap(data.stats.draft),
          low: countedSnap(data.stats.low),
          out: countedSnap(data.stats.out),
        },
        category: Object.fromEntries(
          Object.entries(data.category).map(([id, value]) => [
            id,
            countedSnap(value),
          ]),
        ),
        preparing: data.preparing,
      }
    : {
        status: {
          ALL: { count: -1, more: false },
          PUBLISHED: { count: -1, more: false },
          DRAFT: { count: -1, more: false },
          ARCHIVED: { count: -1, more: false },
        },
        kind: {
          ALL: { count: -1, more: false },
          SINGLE: { count: -1, more: false },
          BUNDLE: { count: -1, more: false },
        },
        stock: {
          low: { count: -1, more: false },
          out: { count: -1, more: false },
          untracked: { count: -1, more: false },
        },
        stats: {
          all: { count: -1, more: false },
          published: { count: -1, more: false },
          draft: { count: -1, more: false },
          low: { count: -1, more: false },
          out: { count: -1, more: false },
        },
        category: {},
        preparing: false,
      };

interface BaseDrifts {
  allocation: string[];
  bundleStock: string[];
  level: string[];
  listing: string[];
  reserved: string[];
  usage: string[];
}

const baseDrifts = async (): Promise<BaseDrifts> => {
  const [level, reserved, allocation, listing, bundleStock, usage] =
    await Promise.all([
      levelDrift(testDb),
      reservedDrift(testDb),
      allocationDrift(testDb),
      listingDrift(testDb),
      bundleStockDrift(testDb),
      usageDrift(testDb),
    ]);
  return { level, reserved, allocation, listing, bundleStock, usage };
};

const assertBaseDrifts = (
  drifts: BaseDrifts,
  name: (suffix: string) => string,
) => {
  assert(
    drifts.level.length === 0,
    name("level-drift"),
    drifts.level.join(","),
  );
  assert(
    drifts.reserved.length === 0,
    name("reserved-drift"),
    drifts.reserved.join(","),
  );
  assert(
    drifts.allocation.length === 0,
    name("allocation-drift"),
    drifts.allocation.join(","),
  );
  assert(
    drifts.listing.length === 0,
    name("listing-drift"),
    drifts.listing.join(","),
  );
  assert(
    drifts.bundleStock.length === 0,
    name("bundle-stock-drift"),
    drifts.bundleStock.join(","),
  );
  assert(
    drifts.usage.length === 0,
    name("usage-drift"),
    drifts.usage.join(","),
  );
};

async function ready() {
  const headers = { cookie: await createSessionCookie(testDb) };
  const [first, second, stranger] = await Promise.all([
    createSession(testDb, "customer"),
    createSession(testDb, "customer"),
    createMember(testDb),
  ]);
  return {
    headers,
    buyerCookies: [first.cookie, second.cookie] as [string, string],
    stranger,
    inventoriesApi: treaty(inventoryRouter, { headers }),
    locationsApi: treaty(locationRouter, { headers }),
    poolsApi: treaty(stockPoolRouter, { headers })["stock-pools"],
    productsApi: treaty(productsRouter, { headers }),
    adminOrders: treaty(ordersRouter, { headers }),
    adminStores: treaty(storeRouter, { headers }),
    visitor: treaty(storeRouter),
    strangerInventories: treaty(inventoryRouter, {
      headers: { cookie: stranger.cookie },
    }),
  };
}

let readyPromise: ReturnType<typeof ready> | undefined;
const ensureReady = () => {
  readyPromise ??= ready();
  return readyPromise;
};

interface LeakSnap {
  facetAll: number;
  facetLow: number;
  facetOut: number;
  getStatus: number;
  list: string[] | null;
}

interface S0Trial {
  heldByStock: Record<string, string[]>;
  leak?: LeakSnap;
  prefix: string;
  productId: string;
  productName: string;
  productOwnedId: string;
  roles: { mainId: string; lyonId: string };
  scenario: 0;
  stockIds: string[];
}

interface S1Trial {
  categoryId: string;
  items: {
    productId: string;
    inventoryId: string;
    variantId: string;
    lowStockAt: number;
    name: string;
  }[];
  prefix: string;
  roles: { mainId: string; lyonId: string };
  scenario: 1;
  stockPoolId: string;
  storeId: string;
}

interface S2Trial {
  inventoryId: string;
  mainId: string;
  orders: { id: string }[];
  origin: string;
  prefix: string;
  productId: string;
  productName: string;
  scenario: 2;
  storeId: string;
  variantId: string;
}

type Trial = S0Trial | S1Trial | S2Trial;

type Act =
  | { op: "probe" }
  | {
      op: "adjust";
      stockId: string;
      locationId?: string;
      delta: number;
    }
  | { op: "count"; stockId: string; locationId?: string; count: number }
  | { op: "transfer"; stockId: string; from: string; to: string; quantity: number }
  | { op: "setThreshold"; stockId: string; lowStockAt: number }
  | { op: "buy"; buyer: 0 | 1 }
  | { op: "pay"; orderId: string }
  | { op: "cancel"; orderId: string }
  | { op: "prepare"; orderId: string; fulfillmentId: string };

interface ProbeCheck {
  detail: string;
  name: string;
  ok: boolean;
}

interface Reply {
  code: string | null;
  probe?: ProbeCheck[];
  status: number;
}

interface S0Snap {
  drifts: BaseDrifts;
  facetsAll: FacetsSnap;
  facetsLow: FacetsSnap;
  heldByStock: Record<string, string[]>;
  items: InventoryRow[];
  leak: LeakSnap;
  levelItems: InventoryRow[];
  levelPage1: string[];
  levelsByStock: StockLevelsSnap[];
  locations: { id: string; name: string }[];
  lowItems: InventoryRow[];
  lyonItems: InventoryRow[];
  mainItems: InventoryRow[];
  outItems: InventoryRow[];
  prefix: string;
  productId: string;
  productName: string;
  roles: { mainId: string; lyonId: string };
  scenario: 0;
  stockIds: string[];
}

interface S1Snap {
  drifts: BaseDrifts & { storeStock: unknown[] };
  facets: ProductFacetsSnap;
  inventories: InventoryRow[];
  lowProducts: ProductRowSnap[];
  outProducts: ProductRowSnap[];
  pairs: { inventoryId: string; productId: string }[];
  products: ProductRowSnap[];
  roles: {
    mainId: string;
    lyonId: string;
    categoryId: string;
    productIds: string[];
  };
  scenario: 1;
  storefront: { id: string; stockState: "in" | "low" | "out" }[] | null;
}

interface LowRowSnap {
  id: string;
  lowStockAt: number;
  maxPerUnit: number | null;
  name: string;
  quantity: number;
  state: string;
}

interface OrderSnap {
  fulfillments: { id: string; status: string }[];
  id: string;
  quantity: number;
  status: string;
}

interface S2Snap {
  drifts: BaseDrifts & { fulfillment: string[]; orderNumber: string[] };
  facets: FacetsSnap;
  homeLow: LowRowSnap[];
  inventoryId: string;
  item: InventoryRow | null;
  levels: LevelSnap[] | null;
  listLength: number;
  mainId: string;
  orders: OrderSnap[];
  prefix: string;
  productId: string;
  productName: string;
  scenario: 2;
}

type Snap = S0Snap | S1Snap | S2Snap;

const holdAt = (trial: S0Trial, stockId: string, locationId: string) => {
  const list = trial.heldByStock[stockId];
  if (!list) {
    trial.heldByStock[stockId] = [locationId];
    return;
  }
  if (!list.includes(locationId)) {
    list.push(locationId);
  }
};

const shop = host<Trial, Act, Reply, Snap>({
  open: async (ctx) => {
    installStubs();
    const c = await ensureReady();
    const currentTrial = trialSequence;
    trialSequence += 1;
    const suffix = `${suffixOf(ctx.seed)}${lettersOf(currentTrial)}`;
    const prefix = suffix;
    const scenario = scenarioOf(ctx.seed);

    const { data: startLocations, error: startError } =
      await c.locationsApi.locations.get();
    if (startError || !startLocations?.[0]) {
      throw new Error(`initial locations: ${JSON.stringify(startError)}`);
    }
    const main = startLocations[0];

    if (scenario === 0) {
      const { data: lyon, error: lyonError } =
        await c.locationsApi.locations.post({ name: `Loc ${suffix}` });
      if (lyonError || !lyon) {
        throw new Error(`lyon location: ${JSON.stringify(lyonError)}`);
      }
      const specs = [
        ["a", 50, 100, main.id],
        ["b", 2, 20, main.id],
        ["c", 0, 5, lyon.id],
        ["d", 50, 5, main.id],
        ["tie", 5, 10, main.id],
      ] as const;
      const stockResults = await Promise.all(
        specs.map(([key, quantity, lowStockAt, locationId]) =>
          c.inventoriesApi.inventories.post({
            name: `${prefix} ${key}`,
            dimension: "COUNT",
            quantity,
            lowStockAt,
            locationId,
          }),
        ),
      );
      const stockIds: string[] = [];
      for (const result of stockResults) {
        if (result.error || !result.data) {
          throw new Error(`stock: ${JSON.stringify(result.error)}`);
        }
        stockIds.push(result.data.id);
      }
      const category = await createTestCategory({ testDb });
      const productName = `${prefix} product`;
      const { data: product, error: productError } =
        await c.productsApi.products.post({
          translations: translated(productName),
          status: "PUBLISHED",
          categoryId: category.id,
          images: [{ position: 0, file: file(cumin) }],
          inventories: [
            {
              ref: "pot",
              name: `${prefix} tie`,
              dimension: "COUNT",
              quantity: 5,
              lowStockAt: 10,
            },
          ],
          variants: [
            {
              prices: [{ storeId: spiceWorldStoreId, amount: 500 }],
              attributeValueIds: [],
              stock: [{ ref: "pot", quantityPerUnit: 1 }],
            },
          ],
        });
      if (productError || !product || product.kind !== "SINGLE") {
        throw new Error(`product: ${JSON.stringify(productError)}`);
      }
      const productOwned = product.inventories[0];
      if (!productOwned) {
        throw new Error("product has no inventory");
      }
      const heldByStock: Record<string, string[]> = {};
      stockIds.forEach((id, index) => {
        const spec = specs[index];
        if (spec) {
          heldByStock[id] = [spec[3]];
        }
      });
      heldByStock[productOwned.id] = [main.id];
      stockIds.push(productOwned.id);
      return {
        scenario: 0,
        prefix,
        productName,
        productId: product.id,
        productOwnedId: productOwned.id,
        stockIds,
        heldByStock,
        roles: { mainId: main.id, lyonId: lyon.id },
      };
    }

    if (scenario === 1) {
      const { data: lyon, error: lyonError } =
        await c.locationsApi.locations.post({ name: `Loc ${suffix}` });
      if (lyonError || !lyon) {
        throw new Error(`lyon location: ${JSON.stringify(lyonError)}`);
      }
      const { data: pool, error: poolError } = await c.poolsApi.post({
        name: `Pool ${suffix}`,
        locations: [main.id, lyon.id],
      });
      if (poolError || !pool) {
        throw new Error(`pool: ${JSON.stringify(poolError)}`);
      }
      const handle = `shop-${suffix}`;
      const { data: store, error: storeError } =
        await c.adminStores.stores.post({
          name: `Shop ${handle}`,
          handle,
          locales: [LOCALE],
          defaultLocale: LOCALE,
          currency: "EUR",
          stockPoolId: pool.id,
        });
      if (storeError || !store) {
        throw new Error(`store: ${JSON.stringify(storeError)}`);
      }
      const category = await createTestCategory({ testDb });
      const specs = [
        ["pa", 20, 5, main.id],
        ["pb", 5, 5, main.id],
        ["pc", 0, 5, main.id],
        ["pd", 4, 5, lyon.id],
      ] as const;
      const created = await Promise.all(
        specs.map(async ([key, quantity, lowStockAt, locationId]) => {
          const { data, error } = await c.productsApi.products.post({
            translations: translated(`${prefix} ${key}`),
            status: "PUBLISHED",
            categoryId: category.id,
            locationId,
            images: [{ position: 0, file: file(cumin) }],
            inventories: [
              {
                ref: "pot",
                name: `${prefix} stock ${key}`,
                dimension: "COUNT",
                quantity,
                lowStockAt,
              },
            ],
            variants: [
              {
                prices: [{ storeId: store.id, amount: 500 }],
                attributeValueIds: [],
                stock: [{ ref: "pot", quantityPerUnit: 1 }],
              },
            ],
          });
          if (error || !data || data.kind !== "SINGLE") {
            throw new Error(`product ${key}: ${JSON.stringify(error)}`);
          }
          const inventory = data.inventories[0];
          const variant = data.variants[0];
          if (!(inventory && variant)) {
            throw new Error(`product ${key} has no inventory or variant`);
          }
          return {
            productId: data.id,
            inventoryId: inventory.id,
            variantId: variant.id,
            lowStockAt,
            name: `${prefix} ${key}`,
          };
        }),
      );
      const waitReady = async (tries: number): Promise<void> => {
        const { data, error } = await c.productsApi.products.facets.get({
          query: { locale: LOCALE, storeId: store.id },
        });
        if (error) {
          throw new Error(`store facets: ${JSON.stringify(error)}`);
        }
        if (data && !data.preparing) {
          return;
        }
        if (tries <= 0) {
          throw new Error("store shelf is still being recounted");
        }
        await Bun.sleep(20);
        await waitReady(tries - 1);
      };
      await waitReady(200);
      return {
        scenario: 1,
        prefix,
        categoryId: category.id,
        storeId: store.id,
        stockPoolId: pool.id,
        items: created,
        roles: { mainId: main.id, lyonId: lyon.id },
      };
    }

    const { data: pool, error: poolError } = await c.poolsApi.post({
      name: `Pool ${suffix}`,
      locations: [main.id],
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
    const category = await createTestCategory({ testDb });
    const productName = `${prefix} product`;
    const { data: product, error: productError } =
      await c.productsApi.products.post({
        translations: translated(productName),
        status: "PUBLISHED",
        categoryId: category.id,
        images: [{ position: 0, file: file(cumin) }],
        inventories: [
          {
            ref: "pot",
            name: `${prefix} stock`,
            dimension: "COUNT",
            quantity: 4,
            lowStockAt: 3,
          },
        ],
        variants: [
          {
            prices: [{ storeId: spiceWorldStoreId, amount: 500 }],
            attributeValueIds: [],
            stock: [{ ref: "pot", quantityPerUnit: 1 }],
          },
        ],
      });
    if (productError || !product || product.kind !== "SINGLE") {
      throw new Error(`product: ${JSON.stringify(productError)}`);
    }
    const inventory = product.inventories[0];
    const variant = product.variants[0];
    if (!(inventory && variant)) {
      throw new Error("product has no inventory or variant");
    }
    return {
      scenario: 2,
      prefix,
      productName,
      origin: originOf(domain),
      storeId: store.id,
      inventoryId: inventory.id,
      variantId: variant.id,
      productId: product.id,
      mainId: main.id,
      orders: [],
    };
  },
  act: async (trial, a) => {
    const c = await ensureReady();
    if (a.op === "probe") {
      if (trial.scenario === 1) {
        const {
          data: list,
          error: listError,
          status: listStatus,
        } = await c.productsApi.products.get({
          query: {
            locale: LOCALE,
            storeId: trial.storeId,
            categories: [trial.categoryId],
            sortBy: "stock",
            sortDir: "asc",
            take: 100,
          },
        });
        const {
          data: facetsData,
          error: facetsError,
          status: facetsStatus,
        } = await c.productsApi.products.facets.get({
          query: {
            locale: LOCALE,
            storeId: trial.storeId,
            categories: [trial.categoryId],
          },
        });
        const checks: ProbeCheck[] = [];
        const rows = listError ? [] : (list ?? []);
        checks.push({
          name: "s1-probe-list-status",
          ok: listStatus === 200 && !listError && Array.isArray(list),
          detail: JSON.stringify(listError),
        });
        const ranks = rows.map((row) =>
          row.stockState ? urgencyOf(row.stockState) : 3,
        );
        checks.push({
          name: "s1-probe-list-order",
          ok: ranks.every(
            (rank, index) => index === 0 || (ranks[index - 1] ?? 0) <= rank,
          ),
          detail: JSON.stringify(ranks),
        });
        checks.push({
          name: "s1-probe-list-shape",
          ok: rows.every(
            (row) =>
              row.stockState !== null &&
              typeof row.totalStock === "number" &&
              row.totalStock >= 0 &&
              row.stockDimension !== null,
          ),
          detail: JSON.stringify(rows.map((row) => row.id)),
        });
        checks.push({
          name: "s1-probe-facets-status",
          ok: facetsStatus === 200 && !facetsError && Boolean(facetsData),
          detail: JSON.stringify(facetsError),
        });
        if (facetsData) {
          const {
            status: statusCounts,
            kind,
            stock,
            stats,
            preparing,
          } = facetsData;
          checks.push({
            name: "s1-probe-facets-sums",
            ok:
              statusCounts.ALL.count ===
                statusCounts.PUBLISHED.count +
                  statusCounts.DRAFT.count +
                  statusCounts.ARCHIVED.count &&
              kind.ALL.count === kind.SINGLE.count + kind.BUNDLE.count &&
              stock.low.count + stock.out.count + stock.untracked.count <=
                statusCounts.ALL.count &&
              stats.low.count <= stats.all.count &&
              stats.out.count <= stats.all.count &&
              typeof preparing === "boolean" &&
              statusCounts.ALL.count >= 0,
            detail: JSON.stringify({ statusCounts, kind, stock, stats }),
          });
        }
        return { status: 200, code: null, probe: checks };
      }
      const {
        data: list,
        error: listError,
        status: listStatus,
      } = await c.inventoriesApi.inventories.get({
        query: { name: trial.prefix, sortBy: "level", take: 100 },
      });
      const {
        data: facetsData,
        error: facetsError,
        status: facetsStatus,
      } = await c.inventoriesApi.inventories.facets.get({
        query: { name: trial.prefix },
      });
      const probeId =
        trial.scenario === 0
          ? (trial.stockIds[0] ?? "")
          : trial.inventoryId;
      const {
        data: levelsData,
        error: levelsError,
        status: levelsStatus,
      } = await c.inventoriesApi.inventories({ id: probeId }).levels.get();
      const checks: ProbeCheck[] = [];
      const rows = listError ? [] : (list ?? []);
      checks.push({
        name: `s${trial.scenario}-probe-list-status`,
        ok: listStatus === 200 && !listError && Array.isArray(list),
        detail: JSON.stringify(listError),
      });
      const expected = rows
        .toSorted(
          (left, right) =>
            urgencyOf(left.state) - urgencyOf(right.state) ||
            levelOf(left.quantity, left.lowStockAt, left.maxPerUnit) -
              levelOf(right.quantity, right.lowStockAt, right.maxPerUnit) ||
            compareText(left.name, right.name) ||
            compareText(left.id, right.id),
        )
        .map((row) => row.id);
      checks.push({
        name: `s${trial.scenario}-probe-list-order`,
        ok:
          JSON.stringify(rows.map((row) => row.id)) ===
          JSON.stringify(expected),
        detail: JSON.stringify({
          got: rows.map((row) => row.id),
          expected,
        }),
      });
      checks.push({
        name: `s${trial.scenario}-probe-list-state`,
        ok: rows.every(
          (row) =>
            row.state === stateOf(row.quantity, row.lowStockAt, row.maxPerUnit),
        ),
        detail: JSON.stringify(
          rows.map((row) => ({
            id: row.id,
            state: row.state,
            quantity: row.quantity,
          })),
        ),
      });
      checks.push({
        name: `s${trial.scenario}-probe-facets-status`,
        ok: facetsStatus === 200 && !facetsError && Boolean(facetsData),
        detail: JSON.stringify(facetsError),
      });
      if (facetsData) {
        const {
          state: stateCounts,
          owner,
          sale,
          restock,
          reserved,
          unused,
          openOrders,
        } = facetsData;
        checks.push({
          name: `s${trial.scenario}-probe-facets-shape`,
          ok:
            stateCounts.all >= 0 &&
            stateCounts.out >= 0 &&
            stateCounts.low >= 0 &&
            stateCounts.all >= stateCounts.out + stateCounts.low &&
            owner.shared >= 0 &&
            owner.product >= 0 &&
            owner.shared + owner.product === stateCounts.all &&
            sale.selling >= 0 &&
            sale.idle >= 0 &&
            sale.selling + sale.idle === stateCounts.all &&
            restock.out >= 0 &&
            restock.low >= 0 &&
            restock.out <= stateCounts.out &&
            restock.low <= stateCounts.low &&
            reserved >= 0 &&
            unused >= 0 &&
            unused <= stateCounts.all &&
            openOrders >= 0,
          detail: JSON.stringify(facetsData),
        });
      }
      checks.push({
        name: `s${trial.scenario}-probe-levels-status`,
        ok: levelsStatus === 200 && !levelsError && Array.isArray(levelsData),
        detail: JSON.stringify(levelsError),
      });
      checks.push({
        name: `s${trial.scenario}-probe-levels-figures`,
        ok: (levelsData ?? []).every(
          (level) =>
            level.quantity === level.onHand - level.reserved &&
            level.onHand >= 0 &&
            level.reserved >= 0 &&
            level.quantity >= 0 &&
            level.onHand >= level.reserved,
        ),
        detail: JSON.stringify(levelsData),
      });
      return { status: 200, code: null, probe: checks };
    }

    if (a.op === "adjust") {
      const { error, status } = await c.inventoriesApi
        .inventories({ id: a.stockId })
        .patch({ adjust: a.delta, locationId: a.locationId });
      const code = Number(status);
      if (
        trial.scenario === 0 &&
        code === 200 &&
        a.delta > 0 &&
        a.locationId
      ) {
        holdAt(trial, a.stockId, a.locationId);
      }
      return { status: code, code: problemCode(error) };
    }
    if (a.op === "count") {
      const { error, status } = await c.inventoriesApi
        .inventories({ id: a.stockId })
        .patch({ count: a.count, locationId: a.locationId });
      const code = Number(status);
      if (
        trial.scenario === 0 &&
        code === 200 &&
        a.count > 0 &&
        a.locationId
      ) {
        holdAt(trial, a.stockId, a.locationId);
      }
      return { status: code, code: problemCode(error) };
    }
    if (a.op === "transfer") {
      const { error, status } = await c.inventoriesApi
        .inventories({ id: a.stockId })
        .transfers.post({ from: a.from, to: a.to, quantity: a.quantity });
      const code = Number(status);
      if (trial.scenario === 0 && code === 200) {
        holdAt(trial, a.stockId, a.to);
      }
      return { status: code, code: problemCode(error) };
    }
    if (a.op === "setThreshold") {
      const { error, status } = await c.inventoriesApi
        .inventories({ id: a.stockId })
        .patch({ lowStockAt: a.lowStockAt });
      return { status: Number(status), code: problemCode(error) };
    }
    if (a.op === "buy") {
      if (trial.scenario !== 2) {
        throw new Error(`unexpected buy in scenario ${trial.scenario}`);
      }
      const { data, error, status } = await treaty(ordersRouter, {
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
      return { status: response.status, code: null };
    }
    if (a.op === "cancel") {
      const { error, status } = await c.adminOrders
        .orders({ id: a.orderId })
        .status.patch({ status: "CANCELLED" });
      return { status: Number(status), code: problemCode(error) };
    }
    if (a.op === "prepare") {
      const { error, status } = await c.adminOrders
        .orders({ id: a.orderId })
        .fulfillments({ fulfillmentId: a.fulfillmentId })
        .patch({ status: "PREPARED" });
      return { status: Number(status), code: problemCode(error) };
    }
    throw new Error("unexpected action");
  },
  observe: async (trial) => {
    const c = await ensureReady();
    if (trial.scenario === 0) {
      const driftPromise = baseDrifts();
      const [
        listRes,
        outRes,
        lowRes,
        levelRes,
        page1Res,
        facetsRes,
        facetsLowRes,
        mainRes,
        lyonRes,
        locationsRes,
        ...levelResults
      ] = await Promise.all([
        c.inventoriesApi.inventories.get({
          query: { name: trial.prefix, take: 100 },
        }),
        c.inventoriesApi.inventories.get({
          query: { name: trial.prefix, state: "out", take: 100 },
        }),
        c.inventoriesApi.inventories.get({
          query: { name: trial.prefix, state: "low", take: 100 },
        }),
        c.inventoriesApi.inventories.get({
          query: { name: trial.prefix, sortBy: "level", take: 100 },
        }),
        c.inventoriesApi.inventories.get({
          query: {
            name: trial.prefix,
            sortBy: "level",
            skip: 1,
            take: 2,
          },
        }),
        c.inventoriesApi.inventories.facets.get({
          query: { name: trial.prefix },
        }),
        c.inventoriesApi.inventories.facets.get({
          query: { name: trial.prefix, state: "low" },
        }),
        c.inventoriesApi.inventories.get({
          query: {
            name: trial.prefix,
            locationId: trial.roles.mainId,
            take: 100,
          },
        }),
        c.inventoriesApi.inventories.get({
          query: {
            name: trial.prefix,
            locationId: trial.roles.lyonId,
            take: 100,
          },
        }),
        c.locationsApi.locations.get(),
        ...trial.stockIds.map((id) =>
          c.inventoriesApi.inventories({ id }).levels.get(),
        ),
      ]);
      const items = listRes.error
        ? []
        : (listRes.data ?? []).map(inventoryRow);
      const locations = locationsRes.error
        ? []
        : (locationsRes.data ?? []).map(({ id, name }) => ({ id, name }));
      const levelsByStock: StockLevelsSnap[] = trial.stockIds.map(
        (id, index) => {
          const result = levelResults[index];
          return {
            id,
            levels: result?.error ? null : levelRows(result?.data),
          };
        },
      );
      let leak = trial.leak;
      if (!leak) {
        const [strangerListRes, strangerFacetsRes, strangerGetRes] =
          await Promise.all([
            c.strangerInventories.inventories.get({
              query: { name: trial.prefix, take: 100 },
            }),
            c.strangerInventories.inventories.facets.get({
              query: { name: trial.prefix },
            }),
            c.strangerInventories.inventories({
              id: trial.productOwnedId,
            }).get(),
          ]);
        leak = {
          list: strangerListRes.error
            ? null
            : (strangerListRes.data ?? []).map(({ id }) => id),
          facetAll: strangerFacetsRes.error
            ? -1
            : (strangerFacetsRes.data?.state.all ?? -1),
          facetOut: strangerFacetsRes.error
            ? -1
            : (strangerFacetsRes.data?.state.out ?? -1),
          facetLow: strangerFacetsRes.error
            ? -1
            : (strangerFacetsRes.data?.state.low ?? -1),
          getStatus: Number(strangerGetRes.status),
        };
        trial.leak = leak;
      }
      const facetData = facetsRes.error ? undefined : facetsRes.data;
      const drift = await driftPromise;
      return {
        scenario: 0,
        prefix: trial.prefix,
        productName: trial.productName,
        productId: trial.productId,
        stockIds: trial.stockIds,
        roles: trial.roles,
        heldByStock: Object.fromEntries(
          Object.entries(trial.heldByStock).map(([id, list]) => [
            id,
            [...list],
          ]),
        ),
        items,
        outItems: outRes.error
          ? []
          : (outRes.data ?? []).map(inventoryRow),
        lowItems: lowRes.error
          ? []
          : (lowRes.data ?? []).map(inventoryRow),
        levelItems: levelRes.error
          ? []
          : (levelRes.data ?? []).map(inventoryRow),
        levelPage1: page1Res.error
          ? []
          : (page1Res.data ?? []).map(({ id }) => id),
        facetsAll: facetsSnap(facetData),
        facetsLow: facetsSnap(
          facetsLowRes.error ? undefined : facetsLowRes.data,
        ),
        mainItems: mainRes.error
          ? []
          : (mainRes.data ?? []).map(inventoryRow),
        lyonItems: lyonRes.error
          ? []
          : (lyonRes.data ?? []).map(inventoryRow),
        levelsByStock,
        locations,
        leak,
        drifts: drift,
      } satisfies S0Snap;
    }
    if (trial.scenario === 1) {
      const base = {
        locale: LOCALE,
        storeId: trial.storeId,
        categories: [trial.categoryId],
      };
      const driftPromise = Promise.all([baseDrifts(), storeStockDrift(testDb)]);
      const [listRes, lowRes, outRes, facetsRes, storefrontRes, inventoryRes] =
        await Promise.all([
          c.productsApi.products.get({ query: { ...base, take: 100 } }),
          c.productsApi.products.get({
            query: { ...base, stock: "low", take: 100 },
          }),
          c.productsApi.products.get({
            query: { ...base, stock: "out", take: 100 },
          }),
          c.productsApi.products.facets.get({ query: base }),
          c.visitor.stores({ storeId: trial.storeId }).products.get({
            query: {
              locale: LOCALE,
              categories: [trial.categoryId],
              take: 100,
            },
          }),
          c.inventoriesApi.inventories.get({
            query: { name: trial.prefix, take: 100 },
          }),
        ]);
      const [baseDrift, storeStock] = await driftPromise;
      return {
        scenario: 1,
        roles: {
          mainId: trial.roles.mainId,
          lyonId: trial.roles.lyonId,
          categoryId: trial.categoryId,
          productIds: trial.items.map(({ productId }) => productId),
        },
        pairs: trial.items.map(({ inventoryId, productId }) => ({
          inventoryId,
          productId,
        })),
        inventories: inventoryRes.error
          ? []
          : (inventoryRes.data ?? []).map(inventoryRow),
        products: listRes.error
          ? []
          : (listRes.data ?? []).map(productRow),
        lowProducts: lowRes.error
          ? []
          : (lowRes.data ?? []).map(productRow),
        outProducts: outRes.error
          ? []
          : (outRes.data ?? []).map(productRow),
        facets: facetsOfProducts(facetsRes.error ? undefined : facetsRes.data),
        storefront: storefrontRes.error
          ? null
          : (storefrontRes.data ?? []).map(({ id, stockState }) => ({
              id,
              stockState,
            })),
        drifts: { ...baseDrift, storeStock },
      } satisfies S1Snap;
    }
    const driftPromise = baseDrifts();
    const fulfillmentPromise = fulfillmentDrift(testDb);
    const orderNumberPromise = orderNumberDrift(testDb);
    const orderIds = trial.orders.map(({ id }) => id);
    const ordersPromise =
      orderIds.length > 0
        ? testDb.db.query.order.findMany({
            where: { id: { in: orderIds } },
            columns: { id: true, status: true },
            with: {
              items: { columns: { quantity: true } },
              fulfillments: { columns: { id: true, status: true } },
            },
          })
        : Promise.resolve([]);
    const [listRes, facetsRes, homeLowRes, levelsRes] = await Promise.all([
      c.inventoriesApi.inventories.get({
        query: { name: trial.prefix, take: 100 },
      }),
      c.inventoriesApi.inventories.facets.get({
        query: { name: trial.prefix },
      }),
      c.inventoriesApi.inventories.get({
        query: { state: "low", sortBy: "level", take: 5 },
      }),
      c.inventoriesApi.inventories({ id: trial.inventoryId }).levels.get(),
    ]);
    const [rawBase, rawFulfillment, rawOrderNumber, orderRows] =
      await Promise.all([
        driftPromise,
        fulfillmentPromise,
        orderNumberPromise,
        ordersPromise,
      ]);
    const items = listRes.error
      ? []
      : (listRes.data ?? []).map(inventoryRow);
    const ordersById = new Map(orderRows.map((row) => [row.id, row]));
    const orders = trial.orders.map(({ id }): OrderSnap => {
      const row = ordersById.get(id);
      if (!row) {
        return { id, status: "MISSING", quantity: 0, fulfillments: [] };
      }
      return {
        id,
        status: row.status,
        quantity: row.items.reduce((sum, item) => sum + item.quantity, 0),
        fulfillments: row.fulfillments.map(({ id: fid, status }) => ({
          id: fid,
          status,
        })),
      };
    });
    return {
      scenario: 2,
      prefix: trial.prefix,
      productName: trial.productName,
      inventoryId: trial.inventoryId,
      productId: trial.productId,
      mainId: trial.mainId,
      item: items[0] ?? null,
      listLength: listRes.error ? -1 : (listRes.data ?? []).length,
      facets: facetsSnap(facetsRes.error ? undefined : facetsRes.data),
      homeLow: homeLowRes.error
        ? []
        : (homeLowRes.data ?? []).map(
            ({ id, name, quantity, lowStockAt, maxPerUnit, state }) => ({
              id,
              name,
              quantity,
              lowStockAt,
              maxPerUnit,
              state,
            }),
          ),
      levels: levelsRes.error ? null : levelRows(levelsRes.data),
      orders,
      drifts: {
        ...rawBase,
        fulfillment: rawFulfillment,
        orderNumber: rawOrderNumber,
      },
    } satisfies S2Snap;
  },
  close: () => {},
});

const localLevel = (
  levelsByStock: StockLevelsSnap[],
  stockId: string,
  locationId: string,
) =>
  levelsByStock
    .find((entry) => entry.id === stockId)
    ?.levels?.find((level) => level.locationId === locationId)?.quantity ?? 0;

const choicesS0 = (s: S0Snap, step: number): Choice<Act>[] => {
  const acts: Choice<Act>[] = [choice<Act>({ op: "probe" }, 2)];
  const stock = s.items[step % s.items.length];
  if (stock) {
    const locations = [s.roles.mainId, s.roles.lyonId];
    const locationId = locations[step % 2] ?? s.roles.mainId;
    acts.push(
      choice<Act>(
        { op: "adjust", stockId: stock.id, locationId, delta: 1 },
        1,
      ),
    );
    acts.push(
      choice<Act>(
        { op: "adjust", stockId: stock.id, locationId, delta: 2 },
        1,
      ),
    );
    if (localLevel(s.levelsByStock, stock.id, locationId) > 0) {
      acts.push(
        choice<Act>(
          { op: "adjust", stockId: stock.id, locationId, delta: -1 },
          1,
        ),
      );
    }
    const cycle = [0, 1, 2, 5, 10, 20, 50];
    acts.push(
      choice<Act>(
        {
          op: "count",
          stockId: stock.id,
          locationId,
          count: cycle[step % cycle.length] ?? 0,
        },
        2,
      ),
    );
    const thresholdCycle = [0, 1, 5, 10, 20, 100];
    acts.push(
      choice<Act>(
        {
          op: "setThreshold",
          stockId: stock.id,
          lowStockAt: thresholdCycle[step % thresholdCycle.length] ?? 0,
        },
        1,
      ),
    );
  }
  for (const item of s.items) {
    const mainQty = localLevel(s.levelsByStock, item.id, s.roles.mainId);
    const lyonQty = localLevel(s.levelsByStock, item.id, s.roles.lyonId);
    if (mainQty > 0) {
      acts.push(
        choice<Act>(
          {
            op: "transfer",
            stockId: item.id,
            from: s.roles.mainId,
            to: s.roles.lyonId,
            quantity: 1,
          },
          1,
        ),
      );
    }
    if (lyonQty > 0) {
      acts.push(
        choice<Act>(
          {
            op: "transfer",
            stockId: item.id,
            from: s.roles.lyonId,
            to: s.roles.mainId,
            quantity: 1,
          },
          1,
        ),
      );
    }
  }
  return acts;
};

const choicesS1 = (s: S1Snap, step: number): Choice<Act>[] => {
  const acts: Choice<Act>[] = [choice<Act>({ op: "probe" }, 2)];
  const inventory = s.inventories[step % s.inventories.length];
  if (inventory) {
    const locations = [s.roles.mainId, s.roles.lyonId];
    const locationId = locations[step % 2] ?? s.roles.mainId;
    acts.push(
      choice<Act>(
        {
          op: "adjust",
          stockId: inventory.id,
          locationId,
          delta: 1,
        },
        1,
      ),
    );
    acts.push(
      choice<Act>(
        {
          op: "adjust",
          stockId: inventory.id,
          locationId,
          delta: 2,
        },
        1,
      ),
    );
    if (inventory.quantity > 0) {
      acts.push(
        choice<Act>(
          {
            op: "adjust",
            stockId: inventory.id,
            locationId,
            delta: -1,
          },
          1,
        ),
      );
      acts.push(
        choice<Act>(
          {
            op: "transfer",
            stockId: inventory.id,
            from: s.roles.mainId,
            to: s.roles.lyonId,
            quantity: 1,
          },
          1,
        ),
      );
      acts.push(
        choice<Act>(
          {
            op: "transfer",
            stockId: inventory.id,
            from: s.roles.lyonId,
            to: s.roles.mainId,
            quantity: 1,
          },
          1,
        ),
      );
    }
    const cycle = [0, 1, 2, 5, 6, 12];
    acts.push(
      choice<Act>(
        {
          op: "count",
          stockId: inventory.id,
          locationId,
          count: cycle[step % cycle.length] ?? 0,
        },
        2,
      ),
    );
  }
  return acts;
};

const choicesS2 = (s: S2Snap): Choice<Act>[] => {
  const acts: Choice<Act>[] = [choice<Act>({ op: "probe" }, 2)];
  if (s.item && s.item.quantity > 0) {
    acts.push(choice<Act>({ op: "buy", buyer: 0 }, 2));
    acts.push(choice<Act>({ op: "buy", buyer: 1 }, 2));
  }
  for (const order of s.orders) {
    if (order.status === "PENDING") {
      acts.push(choice<Act>({ op: "pay", orderId: order.id }, 2));
      acts.push(choice<Act>({ op: "cancel", orderId: order.id }, 2));
    }
    if (order.status === "PAID") {
      const pending = order.fulfillments.find(
        (fulfillment) => fulfillment.status === "PENDING",
      );
      if (pending) {
        acts.push(
          choice<Act>(
            {
              op: "prepare",
              orderId: order.id,
              fulfillmentId: pending.id,
            },
            2,
          ),
        );
      }
    }
  }
  if (s.item) {
    const reserved = s.item.reserved;
    if (reserved > 0) {
      acts.push(
        choice<Act>(
          {
            op: "count",
            stockId: s.inventoryId,
            locationId: s.mainId,
            count: reserved,
          },
          1,
        ),
      );
      acts.push(
        choice<Act>(
          {
            op: "count",
            stockId: s.inventoryId,
            locationId: s.mainId,
            count: reserved - 1,
          },
          1,
        ),
      );
      acts.push(
        choice<Act>(
          {
            op: "count",
            stockId: s.inventoryId,
            locationId: s.mainId,
            count: reserved + 2,
          },
          1,
        ),
      );
    } else {
      acts.push(
        choice<Act>(
          {
            op: "count",
            stockId: s.inventoryId,
            locationId: s.mainId,
            count: 0,
          },
          1,
        ),
      );
      acts.push(
        choice<Act>(
          {
            op: "count",
            stockId: s.inventoryId,
            locationId: s.mainId,
            count: 5,
          },
          1,
        ),
      );
    }
    acts.push(
      choice<Act>(
        {
          op: "adjust",
          stockId: s.inventoryId,
          locationId: s.mainId,
          delta: 1,
        },
        1,
      ),
    );
    if (s.item.quantity > 0) {
      acts.push(
        choice<Act>(
          {
            op: "adjust",
            stockId: s.inventoryId,
            locationId: s.mainId,
            delta: -1,
          },
          1,
        ),
      );
    }
  }
  return acts;
};

const checkReply = (action: Act, reply: Reply) => {
  const { status, code } = reply;
  if (action.op === "probe") {
    assert(status === 200, "probe-status", `probe ${status} ${code ?? ""}`);
    for (const check of reply.probe ?? []) {
      assert(check.ok, check.name, check.detail);
    }
    return;
  }
  if (action.op === "adjust" || action.op === "count") {
    if (status === 200) {
      return;
    }
    assert(
      status === 409 && code === "INSUFFICIENT_STOCK",
      "stock-write-refusal",
      `${action.op} ${status} ${code ?? ""}`,
    );
    return;
  }
  if (action.op === "transfer") {
    if (status === 200) {
      return;
    }
    assert(
      (status === 409 && code === "INSUFFICIENT_STOCK") ||
        (status === 422 && code === "LOCATION_NOT_FOUND"),
      "transfer-refusal",
      `${status} ${code ?? ""}`,
    );
    return;
  }
  if (action.op === "setThreshold") {
    assert(status === 200, "threshold-ok", `${status} ${code ?? ""}`);
    return;
  }
  if (action.op === "buy") {
    if (status === 201) {
      return;
    }
    assert(
      status === 409 && code === "INSUFFICIENT_STOCK",
      "checkout-refusal",
      `${status} ${code ?? ""}`,
    );
    return;
  }
  if (action.op === "pay") {
    assert(status === 200, "webhook-pay-ok", `webhook ${status}`);
    return;
  }
  if (action.op === "cancel") {
    if (status === 200) {
      return;
    }
    assert(
      status === 409 &&
        (code === "ORDER_STATUS_CHANGED" ||
          code === "ORDER_REQUIRES_REFUND" ||
          code === "ORDER_ALREADY_PAID" ||
          code === "INVALID_STATUS_TRANSITION"),
      "cancel-conflict",
      `${status} ${code ?? ""}`,
    );
    return;
  }
  if (status === 200) {
    return;
  }
  assert(
    (status === 409 &&
      (code === "INVALID_FULFILLMENT_TRANSITION" ||
        code === "ORDER_NOT_PAID" ||
        code === "FULFILLMENT_NOT_MOVABLE")) ||
      (status === 404 &&
        (code === "ORDER_NOT_FOUND" || code === "FULFILLMENT_NOT_FOUND")),
    "prepare-conflict",
    `${status} ${code ?? ""}`,
  );
};

const expectedFacets = (rows: InventoryRow[]): FacetsSnap => ({
  state: {
    all: rows.length,
    out: rows.filter(({ state }) => state === "out").length,
    low: rows.filter(({ state }) => state === "low").length,
  },
  owner: {
    shared: rows.filter(({ productId }) => productId === null).length,
    product: rows.filter(({ productId }) => productId !== null).length,
  },
  sale: {
    selling: rows.filter(({ selling }) => selling).length,
    idle: rows.filter(({ selling }) => !selling).length,
  },
  restock: {
    out: rows.filter(
      ({ state, selling }) => state === "out" && selling,
    ).length,
    low: rows.filter(
      ({ state, selling }) => state === "low" && selling,
    ).length,
  },
  reserved: rows.filter(({ reserved }) => reserved > 0).length,
  unused: rows.filter(
    ({ productId, maxPerUnit }) => productId === null && maxPerUnit === null,
  ).length,
  openOrders: 0,
});

const expectedFacetsLow = (rows: InventoryRow[]): FacetsSnap => {
  const low = rows.filter(({ state }) => state === "low");
  return {
    state: {
      all: rows.length,
      out: rows.filter(({ state }) => state === "out").length,
      low: low.length,
    },
    owner: {
      shared: low.filter(({ productId }) => productId === null).length,
      product: low.filter(({ productId }) => productId !== null).length,
    },
    sale: {
      selling: low.filter(({ selling }) => selling).length,
      idle: low.filter(({ selling }) => !selling).length,
    },
    restock: {
      out: rows.filter(
        ({ state, selling }) => state === "out" && selling,
      ).length,
      low: rows.filter(
        ({ state, selling }) => state === "low" && selling,
      ).length,
    },
    reserved: rows.filter(({ reserved }) => reserved > 0).length,
    unused: rows.filter(
      ({ productId, maxPerUnit }) => productId === null && maxPerUnit === null,
    ).length,
    openOrders: 0,
  };
};

const checkS0 = (s: S0Snap) => {
  const name = (suffix: string) => `s0-${suffix}`;
  assertBaseDrifts(s.drifts, name);
  assert(
    s.items.length === s.stockIds.length,
    name("list-size"),
    `${s.items.length} vs ${s.stockIds.length}`,
  );
  const itemIds = new Set(s.items.map(({ id }) => id));
  assert(
    s.stockIds.every((id) => itemIds.has(id)),
    name("list-ids"),
    JSON.stringify([...itemIds]),
  );
  const locationIds = s.locations.map(({ id }) => id);
  const locationNames = new Map(
    s.locations.map(({ id, name: label }) => [id, label]),
  );
  assert(
    locationIds.includes(s.roles.mainId) &&
      locationIds.includes(s.roles.lyonId),
    name("locations-present"),
    JSON.stringify(locationIds),
  );
  const levelsByStock = new Map<string, LevelSnap[]>();
  for (const entry of s.levelsByStock) {
    assert(entry.levels !== null, name("levels-ok"), entry.id);
    const levels = entry.levels ?? [];
    levelsByStock.set(entry.id, levels);
    assert(
      JSON.stringify(levels.map(({ locationId }) => locationId)) ===
        JSON.stringify(locationIds),
      name("levels-locations"),
      `${entry.id}: ${JSON.stringify(levels.map(({ locationId }) => locationId))}`,
    );
    assert(
      levels.every(
        (level) =>
          level.quantity === level.onHand - level.reserved &&
          level.onHand >= 0 &&
          level.reserved >= 0 &&
          level.quantity >= 0 &&
          level.onHand >= level.reserved,
      ),
      name("levels-figures"),
      entry.id,
    );
    assert(
      levels.every(
        (level) => level.locationName === locationNames.get(level.locationId),
      ),
      name("levels-names"),
      entry.id,
    );
  }
  for (const item of s.items) {
    const levels = levelsByStock.get(item.id) ?? [];
    const onHand = levels.reduce((sum, level) => sum + level.onHand, 0);
    const reserved = levels.reduce((sum, level) => sum + level.reserved, 0);
    const left = onHand - reserved;
    assert(item.dimension === "COUNT", name("item-dimension"), item.id);
    assert(item.quantity === left, name("item-quantity"), item.id);
    assert(item.reserved === reserved, name("item-reserved"), item.id);
    assert(
      item.state === stateOf(left, item.lowStockAt, item.maxPerUnit),
      name("item-state"),
      `${item.id} state ${item.state} left ${left}`,
    );
    if (item.id === s.productId || item.productId === s.productId) {
      assert(item.productId === s.productId, name("owned-product"), item.id);
      assert(item.productName === s.productName, name("owned-name"), item.id);
      assert(
        typeof item.productSlug === "string" && item.productSlug.length > 0,
        name("owned-slug"),
        item.id,
      );
      assert(
        typeof item.productImg === "string" && item.productImg.length > 0,
        name("owned-image"),
        item.id,
      );
      assert(item.selling === true, name("owned-selling"), item.id);
      assert(item.maxPerUnit === 1, name("owned-max"), item.id);
      assert(
        item.usedBy.products === 1 && item.usedBy.variants === 1,
        name("owned-used"),
        JSON.stringify(item.usedBy),
      );
    } else {
      assert(item.productId === null, name("shared-product"), item.id);
      assert(item.productName === null, name("shared-name"), item.id);
      assert(item.productSlug === null, name("shared-slug"), item.id);
      assert(item.productImg === null, name("shared-image"), item.id);
      assert(item.selling === false, name("shared-selling"), item.id);
      assert(item.maxPerUnit === null, name("shared-max"), item.id);
      assert(
        item.usedBy.products === 0 && item.usedBy.variants === 0,
        name("shared-used"),
        JSON.stringify(item.usedBy),
      );
    }
  }
  const orderedByName = s.items.toSorted(
    (a, b) =>
      urgencyOf(a.state) - urgencyOf(b.state) ||
      compareText(a.name, b.name) ||
      compareText(a.id, b.id),
  );
  assert(
    JSON.stringify(s.items.map(({ id }) => id)) ===
      JSON.stringify(orderedByName.map(({ id }) => id)),
    name("default-order"),
    JSON.stringify(s.items.map(({ id }) => id)),
  );
  assert(
    JSON.stringify(s.outItems.map(({ id }) => id)) ===
      JSON.stringify(
        s.items
          .filter(({ state }) => state === "out")
          .toSorted(
            (a, b) =>
              compareText(a.name, b.name) || compareText(a.id, b.id),
          )
          .map(({ id }) => id),
      ),
    name("out-list"),
    JSON.stringify(s.outItems.map(({ id }) => id)),
  );
  assert(
    JSON.stringify(s.lowItems.map(({ id }) => id)) ===
      JSON.stringify(
        s.items
          .filter(({ state }) => state === "low")
          .toSorted(
            (a, b) =>
              compareText(a.name, b.name) || compareText(a.id, b.id),
          )
          .map(({ id }) => id),
      ),
    name("low-list"),
    JSON.stringify(s.lowItems.map(({ id }) => id)),
  );
  const orderedByLevel = s.items.toSorted(
    (a, b) =>
      urgencyOf(a.state) - urgencyOf(b.state) ||
      levelOf(a.quantity, a.lowStockAt, a.maxPerUnit) -
        levelOf(b.quantity, b.lowStockAt, b.maxPerUnit) ||
      compareText(a.name, b.name) ||
      compareText(a.id, b.id),
  );
  const expectedLevelIds = orderedByLevel.map(({ id }) => id);
  assert(
    JSON.stringify(s.levelItems.map(({ id }) => id)) ===
      JSON.stringify(expectedLevelIds),
    name("level-order"),
    JSON.stringify(s.levelItems.map(({ id }) => id)),
  );
  assert(
    s.levelItems.length === s.items.length,
    name("level-size"),
    `${s.levelItems.length}`,
  );
  assert(
    s.levelItems.every((row) => {
      const item = s.items.find(({ id }) => id === row.id);
      return (
        item !== undefined &&
        item.quantity === row.quantity &&
        item.reserved === row.reserved &&
        item.state === row.state &&
        item.name === row.name
      );
    }),
    name("level-rows"),
    JSON.stringify(s.levelItems.map(({ id }) => id)),
  );
  assert(
    JSON.stringify(s.levelPage1) ===
      JSON.stringify(expectedLevelIds.slice(1, 3)),
    name("level-page1"),
    JSON.stringify(s.levelPage1),
  );
  const expectedAll = expectedFacets(s.items);
  assert(
    JSON.stringify(s.facetsAll) === JSON.stringify(expectedAll),
    name("facets-all"),
    JSON.stringify({ got: s.facetsAll, expected: expectedAll }),
  );
  const expectedLow = expectedFacetsLow(s.items);
  assert(
    JSON.stringify(s.facetsLow) === JSON.stringify(expectedLow),
    name("facets-low"),
    JSON.stringify({ got: s.facetsLow, expected: expectedLow }),
  );
  const heldAt = (locationId: string) =>
    s.items.flatMap((item) => {
      const levels = levelsByStock.get(item.id) ?? [];
      const level = levels.find((entry) => entry.locationId === locationId);
      const heldLocations = s.heldByStock[item.id] ?? [];
      const held =
        heldLocations.includes(locationId) ||
        (locationId === s.roles.mainId && heldLocations.length === 0);
      if (!held) {
        return [];
      }
      const left = level ? level.quantity : 0;
      const reserved = level ? level.reserved : 0;
      return [
        {
          ...item,
          quantity: left,
          reserved,
          state: stateOf(left, item.lowStockAt, item.maxPerUnit),
        },
      ];
    });
  const expectAtLocation = (
    rows: InventoryRow[],
    locationId: string,
    suffix: string,
  ) => {
    const expected = heldAt(locationId).toSorted(
      (a, b) =>
        urgencyOf(a.state) - urgencyOf(b.state) ||
        compareText(a.name, b.name) ||
        compareText(a.id, b.id),
    );
    assert(
      JSON.stringify(
        rows.map(({ id, quantity, reserved, state }) => ({
          id,
          quantity,
          reserved,
          state,
        })),
      ) ===
        JSON.stringify(
          expected.map(({ id, quantity, reserved, state }) => ({
            id,
            quantity,
            reserved,
            state,
          })),
        ),
      name(`list-${suffix}`),
      JSON.stringify(rows.map(({ id, quantity, reserved, state }) => ({
        id,
        quantity,
        reserved,
        state,
      }))),
    );
  };
  expectAtLocation(s.mainItems, s.roles.mainId, "main");
  expectAtLocation(s.lyonItems, s.roles.lyonId, "lyon");
  assert(s.leak.list !== null, name("leak-list-ok"), "stranger list failed");
  assert(
    s.leak.list.length === 0,
    name("leak-list"),
    JSON.stringify(s.leak.list),
  );
  assert(
    s.leak.facetAll === 0 && s.leak.facetOut === 0 && s.leak.facetLow === 0,
    name("leak-facets"),
    JSON.stringify(s.leak),
  );
  assert(
    s.leak.getStatus === 404,
    name("leak-get"),
    `${s.leak.getStatus}`,
  );
};

const checkS1 = (s: S1Snap) => {
  const name = (suffix: string) => `s1-${suffix}`;
  assertBaseDrifts(s.drifts, name);
  assert(
    s.drifts.storeStock.length === 0,
    name("store-stock-drift"),
    JSON.stringify(s.drifts.storeStock),
  );
  assert(
    s.inventories.length === s.pairs.length,
    name("inventories-size"),
    `${s.inventories.length}`,
  );
  const inventoryById = new Map(
    s.inventories.map((row) => [row.id, row]),
  );
  const expected = new Map<
    string,
    { state: "in" | "low" | "out"; totalStock: number }
  >();
  for (const pair of s.pairs) {
    const inventory = inventoryById.get(pair.inventoryId);
    assert(inventory !== undefined, name("inventory-known"), pair.inventoryId);
    if (!inventory) {
      continue;
    }
    assert(
      inventory.productId === pair.productId,
      name("inventory-product"),
      `${pair.inventoryId} ${inventory.productId}`,
    );
    assert(
      inventory.state ===
        stateOf(inventory.quantity, inventory.lowStockAt, inventory.maxPerUnit),
      name("inventory-state"),
      `${pair.inventoryId} ${inventory.state}`,
    );
    assert(
      inventory.selling &&
        inventory.maxPerUnit === 1 &&
        inventory.productName !== null,
      name("inventory-owned"),
      JSON.stringify(inventory),
    );
    expected.set(pair.productId, {
      state: inventory.state,
      totalStock: inventory.quantity,
    });
  }
  const productIds = new Set(s.roles.productIds);
  assert(
    s.products.length === s.roles.productIds.length,
    name("products-size"),
    `${s.products.length}`,
  );
  for (const row of s.products) {
    assert(productIds.has(row.id), name("product-id"), row.id);
    const want = expected.get(row.id);
    assert(want !== undefined, name("product-known"), row.id);
    assert(
      row.stockState === want?.state,
      name("product-state"),
      `${row.id} ${row.stockState} vs ${want?.state}`,
    );
    assert(
      row.totalStock === want?.totalStock,
      name("product-total"),
      `${row.id} ${row.totalStock} vs ${want?.totalStock}`,
    );
    assert(
      row.stockDimension === "COUNT",
      name("product-dimension"),
      `${row.id} ${row.stockDimension}`,
    );
  }
  const expectedLow = s.products.filter(
    ({ stockState }) => stockState === "low",
  );
  const expectedOut = s.products.filter(
    ({ stockState }) => stockState === "out",
  );
  assert(
    JSON.stringify(s.lowProducts.map(({ id }) => id).toSorted()) ===
      JSON.stringify(expectedLow.map(({ id }) => id).toSorted()),
    name("low-list"),
    JSON.stringify(s.lowProducts.map(({ id }) => id)),
  );
  assert(
    s.lowProducts.every(({ stockState }) => stockState === "low"),
    name("low-list-state"),
    JSON.stringify(s.lowProducts),
  );
  assert(
    JSON.stringify(s.outProducts.map(({ id }) => id).toSorted()) ===
      JSON.stringify(expectedOut.map(({ id }) => id).toSorted()),
    name("out-list"),
    JSON.stringify(s.outProducts.map(({ id }) => id)),
  );
  assert(
    s.outProducts.every(({ stockState }) => stockState === "out"),
    name("out-list-state"),
    JSON.stringify(s.outProducts),
  );
  assert(s.facets.preparing === false, name("preparing-false"), "preparing");
  assert(
    JSON.stringify(s.facets.status.ALL) ===
      JSON.stringify({ count: s.roles.productIds.length, more: false }),
    name("facets-status-all"),
    JSON.stringify(s.facets.status.ALL),
  );
  assert(
    JSON.stringify(s.facets.status.PUBLISHED) ===
      JSON.stringify({ count: s.roles.productIds.length, more: false }),
    name("facets-status-published"),
    JSON.stringify(s.facets.status.PUBLISHED),
  );
  assert(
    s.facets.status.DRAFT.count === 0 &&
      s.facets.status.ARCHIVED.count === 0,
    name("facets-status-other"),
    JSON.stringify(s.facets.status),
  );
  assert(
    JSON.stringify(s.facets.kind.ALL) ===
      JSON.stringify({ count: s.roles.productIds.length, more: false }) &&
      JSON.stringify(s.facets.kind.SINGLE) ===
        JSON.stringify({ count: s.roles.productIds.length, more: false }) &&
      s.facets.kind.BUNDLE.count === 0,
    name("facets-kind"),
    JSON.stringify(s.facets.kind),
  );
  assert(
    s.facets.stock.low.count === expectedLow.length &&
      !s.facets.stock.low.more &&
      s.facets.stock.out.count === expectedOut.length &&
      !s.facets.stock.out.more &&
      s.facets.stock.untracked.count === 0 &&
      !s.facets.stock.untracked.more,
    name("facets-stock"),
    JSON.stringify(s.facets.stock),
  );
  assert(
    s.facets.stats.low.count === expectedLow.length &&
      s.facets.stats.out.count === expectedOut.length &&
      s.facets.stats.all.count >= s.roles.productIds.length &&
      s.facets.stats.published.count >= s.roles.productIds.length &&
      s.facets.stats.all.count <= 10_000,
    name("facets-stats"),
    JSON.stringify(s.facets.stats),
  );
  const categoryCount = s.facets.category[s.roles.categoryId];
  assert(
    categoryCount?.count === s.roles.productIds.length &&
      categoryCount.more === false,
    name("facets-category"),
    JSON.stringify(s.facets.category),
  );
  assert(s.storefront !== null, name("storefront-ok"), "storefront failed");
  assert(
    JSON.stringify((s.storefront ?? []).map(({ id }) => id).toSorted()) ===
      JSON.stringify([...s.roles.productIds].toSorted()),
    name("storefront-ids"),
    JSON.stringify(s.storefront),
  );
  assert(
    (s.storefront ?? []).every(
      ({ id, stockState }) => expected.get(id)?.state === stockState,
    ),
    name("storefront-states"),
    JSON.stringify(s.storefront),
  );
};

const checkS2 = (s: S2Snap) => {
  const name = (suffix: string) => `s2-${suffix}`;
  assertBaseDrifts(s.drifts, name);
  assert(
    s.drifts.fulfillment.length === 0,
    name("fulfillment-drift"),
    JSON.stringify(s.drifts.fulfillment),
  );
  assert(
    s.drifts.orderNumber.length === 0,
    name("order-number-drift"),
    JSON.stringify(s.drifts.orderNumber),
  );
  assert(s.item !== null, name("item-present"), "missing item");
  const item = s.item;
  if (!item) {
    return;
  }
  assert(s.listLength === 1, name("list-size"), `${s.listLength}`);
  assert(item.id === s.inventoryId, name("item-id"), item.id);
  assert(item.productId === s.productId, name("item-product"), `${item.productId}`);
  assert(
    item.productName === s.productName,
    name("item-product-name"),
    `${item.productName}`,
  );
  assert(item.selling === true, name("item-selling"), `${item.selling}`);
  assert(item.maxPerUnit === 1, name("item-max"), `${item.maxPerUnit}`);
  assert(
    item.usedBy.products === 1 && item.usedBy.variants === 1,
    name("item-used"),
    JSON.stringify(item.usedBy),
  );
  assert(item.dimension === "COUNT", name("item-dimension"), item.dimension);
  assert(
    item.state === stateOf(item.quantity, item.lowStockAt, item.maxPerUnit),
    name("item-state"),
    `${item.state} qty ${item.quantity}`,
  );
  assert(s.levels !== null, name("levels-ok"), "levels failed");
  const levels = s.levels ?? [];
  assert(
    levels.some(({ locationId }) => locationId === s.mainId),
    name("levels-main"),
    JSON.stringify(levels),
  );
  assert(
    levels.every(
      (level) =>
        level.quantity === level.onHand - level.reserved &&
        level.onHand >= 0 &&
        level.reserved >= 0 &&
        level.quantity >= 0 &&
        level.onHand >= level.reserved,
    ),
    name("levels-figures"),
    JSON.stringify(levels),
  );
  const levelOnHand = levels.reduce((sum, level) => sum + level.onHand, 0);
  const levelReserved = levels.reduce((sum, level) => sum + level.reserved, 0);
  const levelLeft = levelOnHand - levelReserved;
  assert(item.quantity === levelLeft, name("item-quantity"), `${item.quantity} vs ${levelLeft}`);
  assert(
    item.reserved === levelReserved,
    name("item-reserved"),
    `${item.reserved} vs ${levelReserved}`,
  );
  const allowed = new Set(["PENDING", "PAID", "CANCELLED", "REFUNDED"]);
  assert(
    s.orders.every(({ status }) => allowed.has(status)),
    name("order-status-known"),
    JSON.stringify(s.orders),
  );
  const openOrders = s.orders.filter(
    (order) =>
      (order.status === "PENDING" || order.status === "PAID") &&
      order.fulfillments.some(({ status }) => status === "PENDING"),
  );
  const openQuantity = openOrders.reduce(
    (sum, order) => sum + order.quantity,
    0,
  );
  assert(
    item.reserved === openQuantity,
    name("reserved-matches-orders"),
    `reserved ${item.reserved}, open ${openQuantity}`,
  );
  assert(
    levelReserved === openQuantity,
    name("levels-reserved-matches-orders"),
    `levels ${levelReserved}, open ${openQuantity}`,
  );
  const expected: FacetsSnap = {
    state: {
      all: 1,
      out: item.state === "out" ? 1 : 0,
      low: item.state === "low" ? 1 : 0,
    },
    owner: { shared: 0, product: 1 },
    sale: { selling: 1, idle: 0 },
    restock: {
      out: item.state === "out" && item.selling ? 1 : 0,
      low: item.state === "low" && item.selling ? 1 : 0,
    },
    reserved: item.reserved > 0 ? 1 : 0,
    unused: 0,
    openOrders: openOrders.length,
  };
  assert(
    JSON.stringify(s.facets) === JSON.stringify(expected),
    name("facets"),
    JSON.stringify({ got: s.facets, expected }),
  );
  const homeSorted = s.homeLow.toSorted(
    (a, b) =>
      levelOf(a.quantity, a.lowStockAt, a.maxPerUnit) -
        levelOf(b.quantity, b.lowStockAt, b.maxPerUnit) ||
      compareText(a.name, b.name) ||
      compareText(a.id, b.id),
  );
  assert(s.homeLow.length <= 5, name("home-low-size"), `${s.homeLow.length}`);
  assert(
    s.homeLow.every(({ state }) => state === "low"),
    name("home-low-state"),
    JSON.stringify(s.homeLow),
  );
  assert(
    JSON.stringify(s.homeLow.map(({ id }) => id)) ===
      JSON.stringify(homeSorted.map(({ id }) => id)),
    name("home-low-order"),
    JSON.stringify(s.homeLow.map(({ id }) => id)),
  );
};

export default test<Act, {}, { shop: typeof shop }>({
  id: "inventory-home-sort-races",
  maxSteps: 14,
  concurrency: 2,
  hosts: { shop },
  cover: { s0: 0, s1: 0, s2: 0 },
  state: () => ({}),
  choices(w): Choice<Act>[] {
    const scenario = scenarioOf(w.seed);
    const s = w.snapshots.shop;
    if (s.scenario !== scenario) {
      return [];
    }
    if (s.scenario === 0) {
      return choicesS0(s, w.step);
    }
    if (s.scenario === 1) {
      return choicesS1(s, w.step);
    }
    return choicesS2(s);
  },
  act(w, a) {
    w.hosts.shop.send(a);
  },
  reply(_w, sent, raw) {
    checkReply(sent.action as Act, raw as Reply);
  },
  check(w) {
    const s = w.snapshots.shop;
    w.collect(`s${s.scenario}`);
    if (s.scenario === 0) {
      checkS0(s);
    } else if (s.scenario === 1) {
      checkS1(s);
    } else {
      checkS2(s);
    }
  },
});
