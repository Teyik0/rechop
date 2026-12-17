import type { Choice } from "@anomaly/tear/mbt";

import { testDb } from "../tear/harness";
import { installStubs } from "../tear/stubs";

const { treaty } = await import("@elysia/eden");
const { productsRouter } = await import("@rechop/server/modules/products");
const { storeRouter } = await import("@rechop/server/modules/stores");
const { inventoryRouter } = await import("@rechop/server/modules/inventories");
const { locationRouter, stockPoolRouter } = await import(
  "@rechop/server/modules/locations"
);
const { ordersRouter } = await import("@rechop/server/modules/orders");
const { PUBLIC_ORIGIN_HEADER } = await import("@rechop/server/client");
const { originOf } = await import("@rechop/server/lib/hosts/origins");
const mbt = await import("@anomaly/tear/mbt");
const { choice, host, test } = mbt;
const assert: typeof mbt.assert = mbt.assert;
const {
  createMember,
  createSession,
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
  levelDrift,
  listingDrift,
  priceListListingDrift,
  reservedDrift,
  storeStockDrift,
  unusedPriceListDrift,
} = await import("../utils/drift");

await mockStripe();
await mockUtapi();

const imagePath = `${import.meta.dir}/../public/cumin.webp`;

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

const scenarioOf = (seed: bigint): 0 | 1 =>
  Number((seed < 0n ? -seed : seed) % 3n) === 1 ? 1 : 0;

const errorCode = (error: unknown): string | null => {
  if (!error || typeof error !== "object" || !("value" in error)) {
    return null;
  }
  const value = (error as { value?: unknown }).value;
  if (!value || typeof value !== "object" || !("code" in value)) {
    return null;
  }
  const code = (value as { code?: unknown }).code;
  return typeof code === "string" ? code : null;
};

function unwrap<T>(
  res: { data: T | null | undefined; error?: unknown; status?: number },
  label: string,
): T {
  if (res.error || res.data === null || res.data === undefined) {
    throw new Error(
      `${label} failed (${res.status ?? "?"}): ${JSON.stringify(res.error)}`,
    );
  }
  return res.data;
}

async function ready() {
  const [buyerA, buyerB, stranger] = await Promise.all([
    createSession(testDb, "customer"),
    createSession(testDb, "customer"),
    createMember(testDb),
  ]);
  return {
    buyerCookies: [buyerA.cookie, buyerB.cookie] as [string, string],
    strangerCookie: stranger.cookie,
  };
}

let readyPromise: ReturnType<typeof ready> | undefined;
const ensureReady = () => {
  readyPromise ??= ready();
  return readyPromise;
};

const drifts = async () => {
  const [
    level,
    reserved,
    allocation,
    listing,
    priceListListing,
    bundleStock,
    storeStock,
    unusedPriceList,
  ] = await Promise.all([
    levelDrift(testDb),
    reservedDrift(testDb),
    allocationDrift(testDb),
    listingDrift(testDb),
    priceListListingDrift(testDb),
    bundleStockDrift(testDb),
    storeStockDrift(testDb),
    unusedPriceListDrift(testDb),
  ]);
  return {
    allocation,
    bundleStock,
    level,
    listing,
    priceListListing,
    reserved,
    storeStock,
    unusedPriceList,
  };
};

type DriftSnap = Awaited<ReturnType<typeof drifts>>;

type S0ProductKey =
  | "inMain"
  | "lowMain"
  | "outOne"
  | "outTwo"
  | "draftMain"
  | "untracked"
  | "removed";

type S1StockKey = "out" | "tenth" | "half" | "plenty" | "short";

interface Outcome {
  code: string | null;
  op: string;
  status: number;
}

interface S0ProductFixture {
  id: string;
  inventoryId: string | null;
  variantId: string;
}

interface S0Act {
  add?: boolean;
  amount?: number;
  buyer?: 0 | 1;
  delta?: number;
  from?: string;
  inventoryId?: string;
  locations?: string[];
  lowStockAt?: number;
  op:
    | "toggleStatus"
    | "price"
    | "adjust"
    | "transfer"
    | "pool"
    | "assort"
    | "checkout"
    | "cancel"
    | "threshold";
  orderId?: string;
  productId?: string;
  quantity?: number;
  s: 0;
  status?: "DRAFT" | "PUBLISHED";
  stockPoolId?: string;
  storeId?: string;
  to?: string;
  variantId?: string;
  version?: number;
}

interface S1Act {
  count?: number;
  delta?: number;
  from?: string;
  locationId?: string;
  op: "adjust" | "count" | "transfer" | "deleteTarget";
  quantity?: number;
  s: 1;
  stockId?: string;
  to?: string;
}

type Act = S0Act | S1Act;

interface Reply {
  code: string | null;
  status: number;
}

interface S0Trial {
  categoryId: string;
  cookie: string;
  mainId: string;
  orders: { id: string }[];
  origin: string;
  outcomes: Outcome[];
  poolAId: string;
  poolBId: string;
  products: Record<S0ProductKey, S0ProductFixture>;
  scenario: 0;
  searchName: string;
  secondId: string;
  storeAId: string;
  storeBId: string;
}

interface S1Trial {
  cookie: string;
  mainId: string;
  names: Record<S1StockKey, string>;
  neverId: string;
  outcomes: Outcome[];
  prefix: string;
  scenario: 1;
  secondId: string;
  stocks: Record<S1StockKey, string>;
  targetId: string;
}

type Trial = S0Trial | S1Trial;

interface ListRow {
  carried: boolean | null;
  id: string;
  kind: string;
  lowestStock: {
    available: number;
    dimension: string;
    lowStockAt: number;
  } | null;
  name: string;
  priceMax: number | null;
  priceMin: number | null;
  status: string;
  stockCount: number;
  stockDimension: string | null;
  stockState: string | null;
  totalStock: number | null;
  version: number;
}

interface Counted {
  count: number;
  more: boolean;
}

interface FacetsSnap {
  category: Record<string, Counted>;
  kind: Record<"ALL" | "SINGLE" | "BUNDLE", Counted>;
  preparing: boolean;
  stats: Record<"all" | "published" | "draft" | "low" | "out", Counted>;
  status: Record<"ALL" | "PUBLISHED" | "DRAFT" | "ARCHIVED", Counted>;
  stock: Record<"low" | "out" | "untracked", Counted>;
}

interface InventoryFacetsSnap {
  openOrders: number;
  owner: { product: number; shared: number };
  reserved: number;
  restock: { low: number; out: number };
  sale: { idle: number; selling: number };
  state: { all: number; low: number; out: number };
  unused: number;
}

interface S0Snap {
  countAll: number;
  countPublished: number;
  drifts: DriftSnap;
  facets: FacetsSnap;
  fixtures: Record<S0ProductKey, S0ProductFixture>;
  inAssort: string[];
  levelAsc: string[];
  levelDesc: string[];
  low: string[];
  orders: { id: string; status: string }[];
  out: string[];
  outAssort: string[];
  outcomes: Outcome[];
  pagesLevel: string[][];
  pagesStock: string[][];
  poolLocations: string[];
  roles: {
    categoryId: string;
    mainId: string;
    poolAId: string;
    poolBId: string;
    searchName: string;
    secondId: string;
    storeAId: string;
    storeBId: string;
  };
  rows: ListRow[];
  rowsB: ListRow[];
  scenario: 0;
  search: string[];
  shop: { id: string; stockState: string }[];
  stockAsc: string[];
  stockDesc: string[];
  strangerSearchIds: string[];
  strangerSearchStatus: number;
  strangerStoreStatus: number;
  untracked: string[];
}

interface InventoryRow {
  id: string;
  lowStockAt: number;
  maxPerUnit: number | null;
  name: string;
  productId: string | null;
  quantity: number;
  reserved: number;
  selling: boolean;
  state: string;
}

interface LevelRow {
  locationId: string;
  locationName: string;
  onHand: number;
  quantity: number;
  reserved: number;
}

interface S1Snap {
  drifts: DriftSnap;
  facets: InventoryFacetsSnap;
  facetsNever: InventoryFacetsSnap;
  fixtures: {
    mainId: string;
    names: Record<S1StockKey, string>;
    neverId: string;
    prefix: string;
    secondId: string;
    stocks: Record<S1StockKey, string>;
    targetId: string;
  };
  levels: Record<string, LevelRow[]>;
  locationRows: Record<string, InventoryRow[]>;
  locations: { id: string; name: string }[];
  low: InventoryRow[];
  out: InventoryRow[];
  outcomes: Outcome[];
  pagesLevel: string[][];
  rows: InventoryRow[];
  rowsLevel: InventoryRow[];
  scenario: 1;
}

type Snap = S0Snap | S1Snap;

const inventoryRowOf = (item: {
  id: string;
  lowStockAt: number;
  maxPerUnit: number | null;
  name: string;
  productId: string | null;
  quantity: number;
  reserved: number;
  selling: boolean;
  state: string;
}): InventoryRow => ({
  id: item.id,
  lowStockAt: item.lowStockAt,
  maxPerUnit: item.maxPerUnit,
  name: item.name,
  productId: item.productId,
  quantity: item.quantity,
  reserved: item.reserved,
  selling: item.selling,
  state: item.state,
});

const listRowOf = (item: {
  carried: boolean | null;
  id: string;
  kind: string;
  lowestStock: {
    available: number;
    dimension: string;
    lowStockAt: number;
  } | null;
  name: string;
  priceMax: number | null;
  priceMin: number | null;
  status: string;
  stockCount: number;
  stockDimension: string | null;
  stockState: string | null;
  totalStock: number | null;
  version: number;
}): ListRow => ({
  carried: item.carried,
  id: item.id,
  kind: item.kind,
  lowestStock: item.lowestStock
    ? {
        available: item.lowestStock.available,
        dimension: item.lowestStock.dimension,
        lowStockAt: item.lowestStock.lowStockAt,
      }
    : null,
  name: item.name,
  priceMax: item.priceMax,
  priceMin: item.priceMin,
  status: item.status,
  stockCount: item.stockCount,
  stockDimension: item.stockDimension,
  stockState: item.stockState,
  totalStock: item.totalStock,
  version: item.version,
});

const poll = async <T>(
  read: () => Promise<{ done: boolean; value: T }>,
  tries = 0,
): Promise<T> => {
  const result = await read();
  if (result.done || tries >= 500) {
    return result.value;
  }
  await Bun.sleep(20);
  return await poll(read, tries + 1);
};

const world = host<Trial, Act, Reply, Snap>({
  open: async (ctx) => {
    installStubs();
    const currentTrial = trialSequence;
    trialSequence += 1;
    const suffix = `${suffixOf(ctx.seed)}${lettersOf(currentTrial)}`;
    const scenario = scenarioOf(ctx.seed);
    const member = await createMember(testDb);
    const cookie = member.cookie;
    const organizationId = member.organizationId;
    const locationsApi = treaty(locationRouter, { headers: { cookie } });
    const inventoriesApi = treaty(inventoryRouter, { headers: { cookie } });

    const start = unwrap(
      await locationsApi.locations.get(),
      "s0 locations",
    );
    const main = start[0];
    if (!main) {
      throw new Error("missing main location");
    }

    if (scenario === 0) {
      const secondData = unwrap(
        await locationsApi.locations.post({ name: `second ${suffix}` }),
        "s0 second location",
      );
      const pools = treaty(stockPoolRouter, { headers: { cookie } })[
        "stock-pools"
      ];
      const [poolA, poolB, category] = await Promise.all([
        (async () => {
          const { data, error } = await pools.post({
            name: `pool a ${suffix}`,
            locations: [main.id],
          });
          if (error || !data) {
            throw new Error(`pool a: ${JSON.stringify(error)}`);
          }
          return data;
        })(),
        (async () => {
          const { data, error } = await pools.post({
            name: `pool b ${suffix}`,
            locations: [secondData.id],
          });
          if (error || !data) {
            throw new Error(`pool b: ${JSON.stringify(error)}`);
          }
          return data;
        })(),
        createTestCategory({ testDb, organizationId }),
      ]);
      const storesApi = treaty(storeRouter, { headers: { cookie } });
      const handleA = `shop-a-${suffix}`;
      const handleB = `shop-b-${suffix}`;
      const [storeARes, categoryData] = await Promise.all([
        storesApi.stores.post({
          name: `Shop A ${suffix}`,
          handle: handleA,
          locales: [LOCALE],
          defaultLocale: LOCALE,
          currency: "EUR",
          stockPoolId: poolA.id,
        }),
        Promise.resolve(category),
      ]);
      const storeA = unwrap(storeARes, "s0 store A");
      const storeBRes = await storesApi.stores.post({
        name: `Shop B ${suffix}`,
        handle: handleB,
        locales: [LOCALE],
        defaultLocale: LOCALE,
        currency: "EUR",
        stockPoolId: poolB.id,
        prices: { shareWith: storeA.id },
      });
      const storeB = unwrap(storeBRes, "s0 store B");

      const hostName = `${handleA}.example.com`;
      await serveDomains(testDb, storeA.id, { add: [hostName] });
      const origin = originOf(hostName);
      const productsApi = treaty(productsRouter, { headers: { cookie } });

      const makeProduct = async (
        label: string,
        status: "DRAFT" | "PUBLISHED",
        stock: number | null,
      ) => {
        const price = [{ storeId: storeA.id, amount: 500 }];
        const body =
          stock === null
            ? {
                categoryId: categoryData.id,
                images: [{ file: file(imagePath), position: 0 }],
                status,
                translations: translated(`${suffix} ${label}`),
                variants: [
                  {
                    attributeValueIds: [],
                    prices: price,
                    stock: null,
                  },
                ],
              }
            : {
                categoryId: categoryData.id,
                images: [{ file: file(imagePath), position: 0 }],
                inventories: [
                  {
                    dimension: "COUNT" as const,
                    lowStockAt: 5,
                    name: `stock ${label} ${suffix}`,
                    quantity: stock,
                    ref: "own",
                  },
                ],
                status,
                translations: translated(`${suffix} ${label}`),
                variants: [
                  {
                    attributeValueIds: [],
                    prices: price,
                    stock: [{ quantityPerUnit: 1, ref: "own" }],
                  },
                ],
              };
        const res = await productsApi.products.post(body);
        const data = unwrap(res, `s0 product ${label}`);
        if (data.kind !== "SINGLE") {
          throw new Error("expected single product");
        }
        const variant = data.variants[0];
        if (!variant) {
          throw new Error("missing variant");
        }
        const inventory = data.inventories[0];
        return {
          id: data.id,
          inventoryId: stock === null ? null : (inventory?.id ?? null),
          variantId: variant.id,
        };
      };

      const [
        inMain,
        lowMain,
        outOne,
        outTwo,
        draftMain,
        untracked,
        removed,
      ] = await Promise.all([
        makeProduct("in main", "PUBLISHED", 50),
        makeProduct("low main", "PUBLISHED", 12),
        makeProduct("out one", "PUBLISHED", 0),
        makeProduct("out two", "PUBLISHED", 0),
        makeProduct("draft main", "DRAFT", 10),
        makeProduct("untracked", "PUBLISHED", null),
        makeProduct("removed", "PUBLISHED", 2),
      ]);
      if (!lowMain.inventoryId) {
        throw new Error("missing low main inventory");
      }
      const moved = await inventoriesApi
        .inventories({ id: lowMain.inventoryId })
        .transfers.post({
          from: main.id,
          quantity: 9,
          to: secondData.id,
        });
      unwrap(moved, "s0 initial transfer");
      const patchedStore = await storesApi
        .stores({ storeId: storeA.id })
        .patch({ products: { remove: [removed.id] } });
      unwrap(patchedStore, "s0 remove product");

      return {
        scenario: 0,
        categoryId: categoryData.id,
        cookie,
        mainId: main.id,
        origin,
        orders: [],
        outcomes: [],
        poolAId: poolA.id,
        poolBId: poolB.id,
        products: {
          draftMain,
          inMain,
          lowMain,
          outOne,
          outTwo,
          removed,
          untracked,
        },
        searchName: `${suffix} out one`,
        secondId: secondData.id,
        storeAId: storeA.id,
        storeBId: storeB.id,
      };
    }

    const second = unwrap(
      await locationsApi.locations.post({ name: `second ${suffix}` }),
      "s1 second",
    );
    const target = unwrap(
      await locationsApi.locations.post({ name: `target ${suffix}` }),
      "s1 target",
    );
    const never = unwrap(
      await locationsApi.locations.post({ name: `never ${suffix}` }),
      "s1 never",
    );

    const prefix = suffix;
    const createStock = async (
      label: string,
      quantity: number,
      lowStockAt: number,
    ) => {
      const res = await inventoriesApi.inventories.post({
        dimension: "COUNT",
        locationId: main.id,
        lowStockAt,
        name: `${prefix} ${label}`,
        quantity,
      });
      return unwrap(res, `s1 stock ${label}`);
    };
    const [out, tenth, half, plenty, short] = await Promise.all([
      createStock("a", 0, 5),
      createStock("b", 2, 20),
      createStock("c", 50, 100),
      createStock("d", 50, 5),
      createStock("e", 30, 5),
    ]);
    const category = await createTestCategory({ testDb, organizationId });
    const productsApi = treaty(productsRouter, { headers: { cookie } });
    const linked = await productsApi.products.post({
      categoryId: category.id,
      images: [{ file: file(imagePath), position: 0 }],
      status: "DRAFT",
      translations: translated(`${prefix} linked`),
      variants: [
        {
          attributeValueIds: [],
          prices: [],
          stock: [{ inventoryId: short.id, quantityPerUnit: 101 }],
        },
      ],
    });
    unwrap(linked, "s1 linked product");
    return {
      scenario: 1,
      cookie,
      mainId: main.id,
      names: {
        half: `${prefix} c`,
        out: `${prefix} a`,
        plenty: `${prefix} d`,
        short: `${prefix} e`,
        tenth: `${prefix} b`,
      },
      neverId: never.id,
      outcomes: [],
      prefix,
      secondId: second.id,
      stocks: {
        half: half.id,
        out: out.id,
        plenty: plenty.id,
        short: short.id,
        tenth: tenth.id,
      },
      targetId: target.id,
    };
  },

  act: async (trial, a) => {
    const c = await ensureReady();
    const inventories = treaty(inventoryRouter, {
      headers: { cookie: trial.cookie },
    });
    if (a.s === 0) {
      if (trial.scenario !== 0) {
        throw new Error("scenario mismatch");
      }
      const products = treaty(productsRouter, {
        headers: { cookie: trial.cookie },
      });
      const stores = treaty(storeRouter, {
        headers: { cookie: trial.cookie },
      });
      let status = 0;
      let code: string | null = null;
      if (a.op === "toggleStatus") {
        const res = await products
          .products({ id: a.productId ?? "" })
          .patch(
            { status: a.status },
            { headers: { "x-version": a.version ?? 0 } },
          );
        status = res.status;
        code = errorCode(res.error);
      } else if (a.op === "price") {
        const res = await products
          .products({ id: a.productId ?? "" })
          .patch(
            {
              variants: {
                update: [
                  {
                    id: a.variantId ?? "",
                    prices: {
                      update: [
                        { amount: a.amount ?? 500, storeId: a.storeId ?? "" },
                      ],
                    },
                  },
                ],
              },
            },
            { headers: { "x-version": a.version ?? 0 } },
          );
        status = res.status;
        code = errorCode(res.error);
      } else if (a.op === "adjust") {
        const res = await inventories
          .inventories({ id: a.inventoryId ?? "" })
          .patch({ adjust: a.delta });
        status = res.status;
        code = errorCode(res.error);
      } else if (a.op === "threshold") {
        const res = await inventories
          .inventories({ id: a.inventoryId ?? "" })
          .patch({ lowStockAt: a.lowStockAt });
        status = res.status;
        code = errorCode(res.error);
      } else if (a.op === "transfer") {
        const res = await inventories
          .inventories({ id: a.inventoryId ?? "" })
          .transfers.post({
            from: a.from ?? "",
            quantity: a.quantity ?? 1,
            to: a.to ?? "",
          });
        status = res.status;
        code = errorCode(res.error);
      } else if (a.op === "pool") {
        const res = await treaty(stockPoolRouter, {
          headers: { cookie: trial.cookie },
        })["stock-pools"]({ stockPoolId: a.stockPoolId ?? "" }).patch({
          locations: a.locations,
        });
        status = res.status;
        code = errorCode(res.error);
      } else if (a.op === "assort") {
        const res = await stores
          .stores({ storeId: a.storeId ?? "" })
          .patch({
            products: a.add
              ? { add: [a.productId ?? ""] }
              : { remove: [a.productId ?? ""] },
          });
        status = res.status;
        code = errorCode(res.error);
      } else if (a.op === "checkout") {
        const shopper = treaty(ordersRouter, {
          headers: {
            cookie: c.buyerCookies[a.buyer ?? 0],
            [PUBLIC_ORIGIN_HEADER]: trial.origin,
          },
        });
        const res = await shopper.orders.checkout.post({
          items: [{ quantity: 1, variantId: trial.products.inMain.variantId }],
          locale: LOCALE,
          shippingAddress,
        });
        status = res.status;
        code = errorCode(res.error);
        if (res.data?.order) {
          trial.orders.push({ id: res.data.order.id });
        }
      } else if (a.op === "cancel") {
        const res = await treaty(ordersRouter, {
          headers: { cookie: trial.cookie },
        })
          .orders({ id: a.orderId ?? "" })
          .status.patch({ status: "CANCELLED" });
        status = res.status;
        code = errorCode(res.error);
      }
      trial.outcomes.push({ code, op: a.op, status });
      return { code, status };
    }
    if (trial.scenario !== 1) {
      throw new Error("scenario mismatch");
    }

    const locations = treaty(locationRouter, {
      headers: { cookie: trial.cookie },
    });
    let status = 0;
    let code: string | null = null;
    if (a.op === "adjust") {
      const res = await inventories
        .inventories({ id: a.stockId ?? "" })
        .patch({ adjust: a.delta, locationId: a.locationId });
      status = res.status;
      code = errorCode(res.error);
    } else if (a.op === "count") {
      const res = await inventories
        .inventories({ id: a.stockId ?? "" })
        .patch({ count: a.count ?? 0, locationId: a.locationId });
      status = res.status;
      code = errorCode(res.error);
    } else if (a.op === "transfer") {
      const res = await inventories
        .inventories({ id: a.stockId ?? "" })
        .transfers.post({
          from: a.from ?? "",
          quantity: a.quantity ?? 1,
          to: a.to ?? "",
        });
      status = res.status;
      code = errorCode(res.error);
    } else if (a.op === "deleteTarget") {
      const res = await locations
        .locations({ locationId: a.locationId ?? "" })
        .delete();
      status = res.status;
      code = errorCode(res.error);
    }
    trial.outcomes.push({ code, op: a.op, status });
    return { code, status };
  },

  observe: async (trial) => {
    const c = await ensureReady();
    if (trial.scenario === 0) {
      const productsAdmin = treaty(productsRouter, {
        headers: { cookie: trial.cookie },
      });
      const poolsAdmin = treaty(stockPoolRouter, {
        headers: { cookie: trial.cookie },
      })["stock-pools"];
      const ordersAdmin = treaty(ordersRouter, {
        headers: { cookie: trial.cookie },
      });
      const anyoneStores = treaty(storeRouter);
      const stranger = treaty(productsRouter, {
        headers: { cookie: c.strangerCookie },
      });
      const facetsQuery = { locale: LOCALE, storeId: trial.storeAId };
      const facets = await poll(async () => {
        const res = await productsAdmin.products.facets.get({
          query: facetsQuery,
        });
        const data = unwrap(res, "s0 facets");
        return { done: !data.preparing, value: data };
      });
      if (facets.preparing) {
        throw new Error("s0 recount did not finish");
      }

      const base = { locale: LOCALE, storeId: trial.storeAId };
      const orderPromises = trial.orders.map(async ({ id }) => {
        const res = await ordersAdmin.orders({ id }).get();
        const data = unwrap(res, "s0 order");
        return { id, status: data.status };
      });
      const [
        rowsRes,
        rowsBRes,
        stockAscRes,
        stockDescRes,
        levelAscRes,
        levelDescRes,
        lowRes,
        outRes,
        untrackedRes,
        inAssortRes,
        outAssortRes,
        searchRes,
        countAllRes,
        countPublishedRes,
        shopRes,
        poolRes,
        pageL0,
        pageL1,
        pageS0,
        pageS1,
        strangerStoreRes,
        strangerSearchRes,
      ] = await Promise.all([
        productsAdmin.products.get({
          query: { ...base, take: 100 },
        }),
        productsAdmin.products.get({
          query: { locale: LOCALE, storeId: trial.storeBId, take: 100 },
        }),
        productsAdmin.products.get({
          query: { ...base, sortBy: "stock", sortDir: "asc", take: 100 },
        }),
        productsAdmin.products.get({
          query: { ...base, sortBy: "stock", sortDir: "desc", take: 100 },
        }),
        productsAdmin.products.get({
          query: { ...base, sortBy: "level", sortDir: "asc", take: 100 },
        }),
        productsAdmin.products.get({
          query: { ...base, sortBy: "level", sortDir: "desc", take: 100 },
        }),
        productsAdmin.products.get({
          query: { ...base, stock: "low", take: 100 },
        }),
        productsAdmin.products.get({
          query: { ...base, stock: "out", take: 100 },
        }),
        productsAdmin.products.get({
          query: { ...base, stock: "untracked", take: 100 },
        }),
        productsAdmin.products.get({
          query: { ...base, assortment: "in", take: 100 },
        }),
        productsAdmin.products.get({
          query: { ...base, assortment: "out", take: 100 },
        }),
        productsAdmin.products.get({
          query: { ...base, name: trial.searchName, take: 100 },
        }),
        productsAdmin.products.count.get({ query: {} }),
        productsAdmin.products.count.get({
          query: { status: "PUBLISHED" },
        }),
        anyoneStores
          .stores({ storeId: trial.storeAId })
          .products.get({ query: { locale: LOCALE, take: 100 } }),
        poolsAdmin({ stockPoolId: trial.poolAId }).get(),
        productsAdmin.products.get({
          query: {
            ...base,
            skip: 0,
            sortBy: "level",
            sortDir: "asc",
            take: 4,
          },
        }),
        productsAdmin.products.get({
          query: {
            ...base,
            skip: 4,
            sortBy: "level",
            sortDir: "asc",
            take: 4,
          },
        }),
        productsAdmin.products.get({
          query: {
            ...base,
            skip: 0,
            sortBy: "stock",
            sortDir: "desc",
            take: 4,
          },
        }),
        productsAdmin.products.get({
          query: {
            ...base,
            skip: 4,
            sortBy: "stock",
            sortDir: "desc",
            take: 4,
          },
        }),
        stranger.products.get({
          query: { locale: LOCALE, storeId: trial.storeAId },
        }),
        stranger.products.get({
          query: { locale: LOCALE, name: trial.searchName },
        }),
      ]);
      const rows = unwrap(rowsRes, "s0 rows").map(listRowOf);
      const rowsB = unwrap(rowsBRes, "s0 rowsB").map(listRowOf);
      const pool = unwrap(poolRes, "s0 pool");
      const orders = await Promise.all(orderPromises);
      const strangerSearch = strangerSearchRes.data ?? [];
      return {
        scenario: 0,
        countAll: unwrap(countAllRes, "s0 count all"),
        countPublished: unwrap(countPublishedRes, "s0 count published"),
        drifts: await drifts(),
        facets: facets as FacetsSnap,
        fixtures: trial.products,
        inAssort: unwrap(inAssortRes, "s0 inAssort").map(({ id }) => id),
        levelAsc: unwrap(levelAscRes, "s0 levelAsc").map(({ id }) => id),
        levelDesc: unwrap(levelDescRes, "s0 levelDesc").map(({ id }) => id),
        low: unwrap(lowRes, "s0 low").map(({ id }) => id),
        orders,
        out: unwrap(outRes, "s0 out").map(({ id }) => id),
        outAssort: unwrap(outAssortRes, "s0 outAssort").map(({ id }) => id),
        outcomes: trial.outcomes,
        pagesLevel: [
          unwrap(pageL0, "s0 pageL0").map(({ id }) => id),
          unwrap(pageL1, "s0 pageL1").map(({ id }) => id),
        ],
        pagesStock: [
          unwrap(pageS0, "s0 pageS0").map(({ id }) => id),
          unwrap(pageS1, "s0 pageS1").map(({ id }) => id),
        ],
        poolLocations: pool.locations,
        roles: {
          categoryId: trial.categoryId,
          mainId: trial.mainId,
          poolAId: trial.poolAId,
          poolBId: trial.poolBId,
          searchName: trial.searchName,
          secondId: trial.secondId,
          storeAId: trial.storeAId,
          storeBId: trial.storeBId,
        },
        rows,
        rowsB,
        search: unwrap(searchRes, "s0 search").map(({ id }) => id),
        shop: unwrap(shopRes, "s0 shop").map(({ id, stockState }) => ({
          id,
          stockState,
        })),
        stockAsc: unwrap(stockAscRes, "s0 stockAsc").map(({ id }) => id),
        stockDesc: unwrap(stockDescRes, "s0 stockDesc").map(({ id }) => id),
        strangerSearchIds: strangerSearch.map(({ id }) => id),
        strangerSearchStatus: strangerSearchRes.status,
        strangerStoreStatus: strangerStoreRes.status,
        untracked: unwrap(untrackedRes, "s0 untracked").map(({ id }) => id),
      };
    }

    const inventoriesApi = treaty(inventoryRouter, {
      headers: { cookie: trial.cookie },
    });
    const base = { name: trial.prefix };
    const [
      rowsRes,
      rowsLevelRes,
      page0,
      page1,
      page2,
      lowRes,
      outRes,
      facetsRes,
      facetsNeverRes,
    ] = await Promise.all([
      inventoriesApi.inventories.get({
        query: { ...base, take: 100 },
      }),
      inventoriesApi.inventories.get({
        query: { ...base, sortBy: "level", take: 100 },
      }),
      inventoriesApi.inventories.get({
        query: { ...base, skip: 0, sortBy: "level", take: 2 },
      }),
      inventoriesApi.inventories.get({
        query: { ...base, skip: 2, sortBy: "level", take: 2 },
      }),
      inventoriesApi.inventories.get({
        query: { ...base, skip: 4, sortBy: "level", take: 2 },
      }),
      inventoriesApi.inventories.get({
        query: { ...base, sortBy: "level", state: "low", take: 100 },
      }),
      inventoriesApi.inventories.get({
        query: { ...base, sortBy: "level", state: "out", take: 100 },
      }),
      inventoriesApi.inventories.facets.get({ query: base }),
      inventoriesApi.inventories.facets.get({
        query: { ...base, locationId: trial.neverId },
      }),
    ]);
    const rows = unwrap(rowsRes, "s1 rows").map(inventoryRowOf);
    const stockIds = Object.values(trial.stocks);
    const levelResults = await Promise.all(
      stockIds.map(async (id) => {
        const res = await inventoriesApi.inventories({ id }).levels.get();
        return [id, unwrap(res, "s1 levels")] as const;
      }),
    );
    const levels = Object.fromEntries(
      levelResults.map(([id, entries]) => [
        id,
        entries.map(
          ({ locationId, locationName, onHand, reserved, quantity }) => ({
            locationId,
            locationName,
            onHand,
            quantity,
            reserved,
          }),
        ),
      ]),
    );
    const firstLevels = levels[stockIds[0] ?? ""] ?? [];
    const locations = firstLevels.map(({ locationId, locationName }) => ({
      id: locationId,
      name: locationName,
    }));
    const locationResults = await Promise.all(
      locations.map(async (location) => {
        const res = await inventoriesApi.inventories.get({
          query: {
            ...base,
            locationId: location.id,
            sortBy: "level",
            take: 100,
          },
        });
        return [location.id, unwrap(res, "s1 location rows").map(inventoryRowOf)] as const;
      }),
    );
    const locationRows = Object.fromEntries(locationResults);
    return {
      scenario: 1,
      drifts: await drifts(),
      facets: unwrap(facetsRes, "s1 facets") as InventoryFacetsSnap,
      facetsNever: unwrap(
        facetsNeverRes,
        "s1 facets never",
      ) as InventoryFacetsSnap,
      fixtures: {
        mainId: trial.mainId,
        names: trial.names,
        neverId: trial.neverId,
        prefix: trial.prefix,
        secondId: trial.secondId,
        stocks: trial.stocks,
        targetId: trial.targetId,
      },
      levels,
      locationRows,
      locations,
      low: unwrap(lowRes, "s1 low").map(inventoryRowOf),
      out: unwrap(outRes, "s1 out").map(inventoryRowOf),
      outcomes: trial.outcomes,
      pagesLevel: [
        unwrap(page0, "s1 page0").map(({ id }) => id),
        unwrap(page1, "s1 page1").map(({ id }) => id),
        unwrap(page2, "s1 page2").map(({ id }) => id),
      ],
      rows,
      rowsLevel: unwrap(rowsLevelRes, "s1 rowsLevel").map(inventoryRowOf),
    };
  },

  close: () => {},
});

const s0OutcomeAllowed = (outcome: Outcome) => {
  if (outcome.op === "toggleStatus" || outcome.op === "price") {
    return (
      outcome.status === 200 ||
      (outcome.status === 409 && outcome.code === "VERSION_CONFLICT")
    );
  }
  if (outcome.op === "adjust" || outcome.op === "transfer") {
    return (
      outcome.status === 200 ||
      (outcome.status === 409 && outcome.code === "INSUFFICIENT_STOCK")
    );
  }
  if (outcome.op === "checkout") {
    return (
      outcome.status === 201 ||
      (outcome.status === 409 && outcome.code === "INSUFFICIENT_STOCK")
    );
  }
  if (outcome.op === "cancel") {
    return outcome.status === 200 || outcome.status === 409;
  }
  return outcome.status === 200;
};

const s1OutcomeAllowed = (outcome: Outcome) => {
  if (outcome.op === "adjust") {
    return (
      outcome.status === 200 ||
      (outcome.status === 409 && outcome.code === "INSUFFICIENT_STOCK")
    );
  }
  if (outcome.op === "count") {
    return outcome.status === 200;
  }
  if (outcome.op === "transfer") {
    return (
      outcome.status === 200 ||
      (outcome.status === 409 && outcome.code === "INSUFFICIENT_STOCK") ||
      (outcome.status === 422 && outcome.code === "LOCATION_NOT_FOUND")
    );
  }
  return (
    outcome.status === 200 ||
    (outcome.status === 409 && outcome.code === "LOCATION_HOLDS_STOCK") ||
    (outcome.status === 404 && outcome.code === "LOCATION_NOT_FOUND")
  );
};

const stateRankAsc = (state: string | null) => {
  if (state === "out") {
    return 0;
  }
  if (state === "low") {
    return 1;
  }
  if (state === "in") {
    return 2;
  }
  return 3;
};

const stateRankDesc = (state: string | null) => {
  if (state === "in") {
    return 0;
  }
  if (state === "low") {
    return 1;
  }
  if (state === "out") {
    return 2;
  }
  return 3;
};

const compareNullable = (
  a: number | string | null,
  b: number | string | null,
  dir: "asc" | "desc",
  nullsFirstOnDesc = false,
) => {
  if (a === null && b === null) {
    return 0;
  }
  if (a === null) {
    return dir === "asc" || !nullsFirstOnDesc ? 1 : -1;
  }
  if (b === null) {
    return dir === "asc" || !nullsFirstOnDesc ? -1 : 1;
  }
  if (a === b) {
    return 0;
  }
  return dir === "asc" ? (a < b ? -1 : 1) : a < b ? 1 : -1;
};

const compareStockRows = (
  a: ListRow,
  b: ListRow,
  dir: "asc" | "desc",
) => {
  const rankA = dir === "asc" ? stateRankAsc(a.stockState) : stateRankDesc(a.stockState);
  const rankB = dir === "asc" ? stateRankAsc(b.stockState) : stateRankDesc(b.stockState);
  if (rankA !== rankB) {
    return rankA - rankB;
  }
  if (a.stockState === null) {
    return dir === "asc"
      ? a.id.localeCompare(b.id)
      : b.id.localeCompare(a.id);
  }
  const dim = compareNullable(a.stockDimension, b.stockDimension, dir, true);
  if (dim !== 0) {
    return dim;
  }
  const total = compareNullable(a.totalStock, b.totalStock, dir, true);
  if (total !== 0) {
    return total;
  }
  return dir === "asc" ? a.id.localeCompare(b.id) : b.id.localeCompare(a.id);
};

const s0Ratio = (row: ListRow) =>
  row.lowestStock === null
    ? null
    : row.lowestStock.available / Math.max(row.lowestStock.lowStockAt, 1);

const compareLevelRows = (
  a: ListRow,
  b: ListRow,
  dir: "asc" | "desc",
) => {
  const soldA = a.carried === true && a.priceMin !== null;
  const soldB = b.carried === true && b.priceMin !== null;
  if (soldA !== soldB) {
    return soldA ? -1 : 1;
  }
  if (!soldA) {
    return dir === "asc" ? a.id.localeCompare(b.id) : b.id.localeCompare(a.id);
  }
  const ratio = compareNullable(s0Ratio(a), s0Ratio(b), dir, false);
  if (ratio !== 0) {
    return ratio;
  }
  return dir === "asc" ? a.id.localeCompare(b.id) : b.id.localeCompare(a.id);
};

const countedOf = (n: number): Counted => ({ count: n, more: false });

const expectedFacets = (
  rows: ListRow[],
  categoryId: string,
): FacetsSnap => {
  const status = {
    ALL: countedOf(rows.length),
    ARCHIVED: countedOf(
      rows.filter(({ status: value }) => value === "ARCHIVED").length,
    ),
    DRAFT: countedOf(
      rows.filter(({ status: value }) => value === "DRAFT").length,
    ),
    PUBLISHED: countedOf(
      rows.filter(({ status: value }) => value === "PUBLISHED").length,
    ),
  };
  const kind = {
    ALL: countedOf(rows.length),
    BUNDLE: countedOf(
      rows.filter(({ kind: value }) => value === "BUNDLE").length,
    ),
    SINGLE: countedOf(
      rows.filter(({ kind: value }) => value === "SINGLE").length,
    ),
  };
  const low = rows.filter(({ stockState }) => stockState === "low").length;
  const out = rows.filter(({ stockState }) => stockState === "out").length;
  const untracked = rows.filter(({ stockCount }) => stockCount === 0).length;
  const stock = {
    low: countedOf(low),
    out: countedOf(out),
    untracked: countedOf(untracked),
  };
  const stats = {
    all: countedOf(rows.length),
    draft: status.DRAFT,
    low: countedOf(low),
    out: countedOf(out),
    published: status.PUBLISHED,
  };
  return {
    category: { [categoryId]: countedOf(rows.length) },
    kind,
    preparing: false,
    stats,
    status,
    stock,
  };
};

const checkS0 = (s: S0Snap) => {
  assert(s.drifts.level.length === 0, "s0-level-drift", s.drifts.level.join(","));
  assert(
    s.drifts.reserved.length === 0,
    "s0-reserved-drift",
    s.drifts.reserved.join(","),
  );
  assert(
    s.drifts.allocation.length === 0,
    "s0-allocation-drift",
    s.drifts.allocation.join(","),
  );
  assert(
    s.drifts.listing.length === 0,
    "s0-listing-drift",
    s.drifts.listing.join(","),
  );
  assert(
    s.drifts.priceListListing.length === 0,
    "s0-price-list-listing-drift",
    JSON.stringify(s.drifts.priceListListing),
  );
  assert(
    s.drifts.bundleStock.length === 0,
    "s0-bundle-stock-drift",
    s.drifts.bundleStock.join(","),
  );
  assert(
    s.drifts.storeStock.length === 0,
    "s0-store-stock-drift",
    JSON.stringify(s.drifts.storeStock),
  );
  assert(
    s.drifts.unusedPriceList.length === 0,
    "s0-unused-price-list-drift",
    s.drifts.unusedPriceList.map(({ id }) => id).join(","),
  );
  const badOutcomes = s.outcomes.filter((outcome) => !s0OutcomeAllowed(outcome));
  assert(
    badOutcomes.length === 0,
    "s0-outcomes-allowed",
    JSON.stringify(badOutcomes),
  );
  const fixtureIds = Object.values(s.fixtures)
    .map(({ id }) => id)
    .toSorted();
  const rowIds = s.rows.map(({ id }) => id);
  assert(
    rowIds.length === fixtureIds.length &&
      JSON.stringify(rowIds.toSorted()) === JSON.stringify(fixtureIds),
    "s0-list-exact-ids",
    `rows ${rowIds.join(",")} fixtures ${fixtureIds.join(",")}`,
  );
  assert(
    new Set(rowIds).size === rowIds.length,
    "s0-list-unique",
    rowIds.join(","),
  );
  const rowProblems: string[] = [];
  for (const row of s.rows) {
    if (row.priceMin === null || row.priceMax === null) {
      rowProblems.push(`${row.id}: price missing`);
    } else if (row.priceMin !== row.priceMax || row.priceMin <= 0) {
      rowProblems.push(`${row.id}: price ${row.priceMin}/${row.priceMax}`);
    }
    if (row.carried === false) {
      if (row.stockState !== null) {
        rowProblems.push(`${row.id}: unsold state ${row.stockState}`);
      }
    } else if (row.stockState === null) {
      rowProblems.push(`${row.id}: sold without state`);
    }
    if (row.stockCount === 0) {
      if (row.totalStock !== null || row.lowestStock !== null) {
        rowProblems.push(`${row.id}: untracked totals ${row.totalStock}`);
      }
      if (row.stockState !== null && row.stockState !== "in") {
        rowProblems.push(`${row.id}: untracked state ${row.stockState}`);
      }
    } else {
      if (row.totalStock === null || row.totalStock < 0) {
        rowProblems.push(`${row.id}: totalStock ${row.totalStock}`);
      }
      if (row.lowestStock === null) {
        rowProblems.push(`${row.id}: lowestStock missing`);
      } else {
        if (row.lowestStock.available !== row.totalStock) {
          rowProblems.push(
            `${row.id}: lowest ${row.lowestStock.available} total ${row.totalStock}`,
          );
        }
        if (row.lowestStock.dimension !== "COUNT") {
          rowProblems.push(`${row.id}: dimension ${row.lowestStock.dimension}`);
        }
        const available = row.lowestStock.available;
        const expected =
          available <= 0
            ? "out"
            : available <= row.lowestStock.lowStockAt
              ? "low"
              : "in";
        if (row.carried !== false && row.stockState !== expected) {
          rowProblems.push(
            `${row.id}: state ${row.stockState}, expected ${expected} at ${available}/${row.lowestStock.lowStockAt}`,
          );
        }
      }
    }
  }
  assert(
    rowProblems.length === 0,
    "s0-rows-consistent",
    rowProblems.join("; "),
  );
  const rowsById = new Map(s.rows.map((row) => [row.id, row]));
  const expectedNames = [...s.rows].toSorted(
    (a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id),
  );
  assert(
    JSON.stringify(expectedNames.map(({ id }) => id)) ===
      JSON.stringify(rowIds),
    "s0-default-name-order",
    `${rowIds.join(",")} vs ${expectedNames.map(({ id }) => id).join(",")}`,
  );
  const stockAscExpected = [...s.rows]
    .toSorted((a, b) => compareStockRows(a, b, "asc"))
    .map(({ id }) => id);
  assert(
    JSON.stringify(stockAscExpected) === JSON.stringify(s.stockAsc),
    "s0-stock-asc-order",
    `${s.stockAsc.join(",")} vs ${stockAscExpected.join(",")}`,
  );
  const stockDescExpected = [...s.rows]
    .toSorted((a, b) => compareStockRows(a, b, "desc"))
    .map(({ id }) => id);
  assert(
    JSON.stringify(stockDescExpected) === JSON.stringify(s.stockDesc),
    "s0-stock-desc-order",
    `${s.stockDesc.join(",")} vs ${stockDescExpected.join(",")}`,
  );
  const levelAscExpected = [...s.rows]
    .toSorted((a, b) => compareLevelRows(a, b, "asc"))
    .map(({ id }) => id);
  assert(
    JSON.stringify(levelAscExpected) === JSON.stringify(s.levelAsc),
    "s0-level-asc-order",
    `${s.levelAsc.join(",")} vs ${levelAscExpected.join(",")}`,
  );
  const levelDescExpected = [...s.rows]
    .toSorted((a, b) => compareLevelRows(a, b, "desc"))
    .map(({ id }) => id);
  assert(
    JSON.stringify(levelDescExpected) === JSON.stringify(s.levelDesc),
    "s0-level-desc-order",
    `${s.levelDesc.join(",")} vs ${levelDescExpected.join(",")}`,
  );
  const idsOfState = (state: string) =>
    s.rows
      .filter((row) => row.stockState === state)
      .map(({ id }) => id)
      .toSorted();
  assert(
    JSON.stringify(s.low.toSorted()) === JSON.stringify(idsOfState("low")),
    "s0-low-filter",
    `${s.low.join(",")} vs ${idsOfState("low").join(",")}`,
  );
  assert(
    JSON.stringify(s.out.toSorted()) === JSON.stringify(idsOfState("out")),
    "s0-out-filter",
    `${s.out.join(",")} vs ${idsOfState("out").join(",")}`,
  );
  const untrackedIds = s.rows
    .filter(({ stockCount }) => stockCount === 0)
    .map(({ id }) => id)
    .toSorted();
  assert(
    JSON.stringify(s.untracked.toSorted()) === JSON.stringify(untrackedIds),
    "s0-untracked-filter",
    `${s.untracked.join(",")} vs ${untrackedIds.join(",")}`,
  );
  const carriedIn = s.rows
    .filter(({ carried }) => carried === true)
    .map(({ id }) => id)
    .toSorted();
  const carriedOut = s.rows
    .filter(({ carried }) => carried === false)
    .map(({ id }) => id)
    .toSorted();
  assert(
    JSON.stringify(s.inAssort.toSorted()) === JSON.stringify(carriedIn),
    "s0-assortment-in",
    `${s.inAssort.join(",")} vs ${carriedIn.join(",")}`,
  );
  assert(
    JSON.stringify(s.outAssort.toSorted()) === JSON.stringify(carriedOut),
    "s0-assortment-out",
    `${s.outAssort.join(",")} vs ${carriedOut.join(",")}`,
  );
  assert(
    carriedIn.length + carriedOut.length === s.rows.length,
    "s0-assortment-partition",
    `${carriedIn.length}+${carriedOut.length} vs ${s.rows.length}`,
  );
  assert(
    s.search.length === 1 && s.search[0] === s.fixtures.outOne.id,
    "s0-search-exact",
    s.search.join(","),
  );
  assert(
    JSON.stringify(s.pagesLevel.flat()) === JSON.stringify(s.levelAsc) &&
      s.pagesLevel.every((page) => page.length <= 4),
    "s0-level-pages",
    JSON.stringify(s.pagesLevel),
  );
  assert(
    JSON.stringify(s.pagesStock.flat()) === JSON.stringify(s.stockDesc) &&
      s.pagesStock.every((page) => page.length <= 4),
    "s0-stock-pages",
    JSON.stringify(s.pagesStock),
  );
  const expected = expectedFacets(s.rows, s.roles.categoryId);
  assert(
    Bun.deepEquals(s.facets, expected),
    "s0-facets-exact",
    `${JSON.stringify(s.facets)} vs ${JSON.stringify(expected)}`,
  );
  assert(
    s.countAll === s.rows.length,
    "s0-count-all",
    `${s.countAll} vs ${s.rows.length}`,
  );
  assert(
    s.countPublished ===
      s.rows.filter(({ status }) => status === "PUBLISHED").length,
    "s0-count-published",
    `${s.countPublished}`,
  );
  const shopExpected = Object.fromEntries(
    s.rows
      .filter(
        (row) =>
          row.status === "PUBLISHED" &&
          row.carried === true &&
          row.priceMin !== null &&
          row.stockState !== null,
      )
      .map((row) => [row.id, row.stockState]),
  );
  const shopActual = Object.fromEntries(
    s.shop.map(({ id, stockState }) => [id, stockState]),
  );
  assert(
    Bun.deepEquals(shopActual, shopExpected),
    "s0-shop-stock",
    `${JSON.stringify(shopActual)} vs ${JSON.stringify(shopExpected)}`,
  );
  const rowsBProblems: string[] = [];
  const bById = new Map(s.rowsB.map((row) => [row.id, row]));
  for (const row of s.rowsB) {
    if (row.carried !== true) {
      rowsBProblems.push(`${row.id}: carried ${row.carried}`);
    }
    const a = rowsById.get(row.id);
    if (!a) {
      rowsBProblems.push(`${row.id}: missing in A`);
    } else if (a.priceMin !== row.priceMin || a.priceMax !== row.priceMax) {
      rowsBProblems.push(
        `${row.id}: price ${row.priceMin}/${row.priceMax} vs ${a.priceMin}/${a.priceMax}`,
      );
    }
    if (row.stockCount === 0) {
      if (row.stockState !== "in" || row.totalStock !== null) {
        rowsBProblems.push(`${row.id}: untracked ${row.stockState}`);
      }
    } else if (row.lowestStock === null || row.totalStock === null) {
      rowsBProblems.push(`${row.id}: totals missing`);
    } else {
      if (row.lowestStock.available !== row.totalStock) {
        rowsBProblems.push(`${row.id}: lowest ${row.lowestStock.available} total ${row.totalStock}`);
      }
      const available = row.lowestStock.available;
      const state =
        available <= 0
          ? "out"
          : available <= row.lowestStock.lowStockAt
            ? "low"
            : "in";
      if (row.stockState !== state) {
        rowsBProblems.push(`${row.id}: state ${row.stockState} vs ${state}`);
      }
    }
  }
  assert(
    rowsBProblems.length === 0,
    "s0-store-b-rows",
    rowsBProblems.join("; "),
  );
  assert(
    JSON.stringify(s.rowsB.map(({ id }) => id).toSorted()) ===
      JSON.stringify(fixtureIds),
    "s0-store-b-ids",
    s.rowsB.map(({ id }) => id).join(","),
  );
  assert(
    s.poolLocations.length > 0 &&
      new Set(s.poolLocations).size === s.poolLocations.length &&
      s.poolLocations.every(
        (id) => id === s.roles.mainId || id === s.roles.secondId,
      ),
    "s0-pool-locations",
    s.poolLocations.join(","),
  );
  assert(
    s.orders.every(
      ({ status }) => status === "PENDING" || status === "CANCELLED",
    ),
    "s0-orders-status",
    JSON.stringify(s.orders),
  );
  assert(
    s.strangerStoreStatus === 422,
    "s0-stranger-store-status",
    `${s.strangerStoreStatus}`,
  );
  assert(
    s.strangerSearchStatus === 200 && s.strangerSearchIds.length === 0,
    "s0-stranger-search",
    `${s.strangerSearchStatus} ${s.strangerSearchIds.join(",")}`,
  );
  assert(
    bById.size === s.rowsB.length,
    "s0-store-b-unique",
    `${bById.size} vs ${s.rowsB.length}`,
  );
};

const s1Rank = (state: string) =>
  state === "out" ? 0 : state === "low" ? 1 : 2;

const s1MinPerUnit = (row: InventoryRow) => row.maxPerUnit ?? 1;

const s1ExpectedState = (row: InventoryRow, quantity: number) => {
  if (quantity < s1MinPerUnit(row)) {
    return "out";
  }
  if (quantity <= row.lowStockAt || quantity < (row.maxPerUnit ?? 0)) {
    return "low";
  }
  return "in";
};

const s1Ratio = (row: InventoryRow, quantity: number) =>
  quantity / Math.max(row.lowStockAt, (row.maxPerUnit ?? 1) - 1, 1);

const s1ExpectedFacets = (rows: InventoryRow[]): InventoryFacetsSnap => ({
  openOrders: 0,
  owner: {
    product: rows.filter(({ productId }) => productId !== null).length,
    shared: rows.filter(({ productId }) => productId === null).length,
  },
  reserved: rows.filter(({ reserved }) => reserved > 0).length,
  restock: {
    low: rows.filter(
      ({ selling, state }) => selling && state === "low",
    ).length,
    out: rows.filter(
      ({ selling, state }) => selling && state === "out",
    ).length,
  },
  sale: {
    idle: rows.filter(({ selling }) => !selling).length,
    selling: rows.filter(({ selling }) => selling).length,
  },
  state: {
    all: rows.length,
    low: rows.filter(({ state }) => state === "low").length,
    out: rows.filter(({ state }) => state === "out").length,
  },
  unused: rows.filter(
    ({ maxPerUnit, productId }) => productId === null && maxPerUnit === null,
  ).length,
});

const checkS1 = (s: S1Snap) => {
  assert(s.drifts.level.length === 0, "s1-level-drift", s.drifts.level.join(","));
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
  assert(
    s.drifts.priceListListing.length === 0,
    "s1-price-list-listing-drift",
    JSON.stringify(s.drifts.priceListListing),
  );
  assert(
    s.drifts.bundleStock.length === 0,
    "s1-bundle-stock-drift",
    s.drifts.bundleStock.join(","),
  );
  assert(
    s.drifts.storeStock.length === 0,
    "s1-store-stock-drift",
    JSON.stringify(s.drifts.storeStock),
  );
  assert(
    s.drifts.unusedPriceList.length === 0,
    "s1-unused-price-list-drift",
    s.drifts.unusedPriceList.map(({ id }) => id).join(","),
  );
  const badOutcomes = s.outcomes.filter((outcome) => !s1OutcomeAllowed(outcome));
  assert(
    badOutcomes.length === 0,
    "s1-outcomes-allowed",
    JSON.stringify(badOutcomes),
  );
  const fixtureIds = Object.values(s.fixtures.stocks).toSorted();
  const rowIds = s.rows.map(({ id }) => id);
  assert(
    rowIds.length === fixtureIds.length &&
      JSON.stringify(rowIds.toSorted()) === JSON.stringify(fixtureIds),
    "s1-list-exact-ids",
    `${rowIds.join(",")} vs ${fixtureIds.join(",")}`,
  );
  const rowProblems: string[] = [];
  const keyById = new Map(
    Object.entries(s.fixtures.stocks).map(([key, id]) => [id, key]),
  );
  for (const row of s.rows) {
    if (row.quantity < 0 || row.reserved < 0 || row.reserved > row.quantity + row.reserved) {
      rowProblems.push(`${row.id}: qty ${row.quantity}/${row.reserved}`);
    }
    if (row.reserved !== 0) {
      rowProblems.push(`${row.id}: reserved ${row.reserved}`);
    }
    if (row.productId !== null) {
      rowProblems.push(`${row.id}: productId ${row.productId}`);
    }
    if (row.selling) {
      rowProblems.push(`${row.id}: selling`);
    }
    const key = keyById.get(row.id);
    if (key) {
      const name = s.fixtures.names[key as S1StockKey];
      if (row.name !== name) {
        rowProblems.push(`${row.id}: name ${row.name} vs ${name}`);
      }
      const expectedMax = key === "short" ? 101 : null;
      if (row.maxPerUnit !== expectedMax) {
        rowProblems.push(`${row.id}: maxPerUnit ${row.maxPerUnit}`);
      }
    }
    const state = s1ExpectedState(row, row.quantity);
    if (row.state !== state) {
      rowProblems.push(`${row.id}: state ${row.state} vs ${state}`);
    }
  }
  assert(
    rowProblems.length === 0,
    "s1-rows-consistent",
    rowProblems.join("; "),
  );
  const expectedOrder = (rows: InventoryRow[]) =>
    [...rows]
      .toSorted((a, b) => {
        const rank = s1Rank(a.state) - s1Rank(b.state);
        if (rank !== 0) {
          return rank;
        }
        return a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
      })
      .map(({ id }) => id);
  assert(
    JSON.stringify(expectedOrder(s.rows)) === JSON.stringify(rowIds),
    "s1-default-order",
    `${rowIds.join(",")} vs ${expectedOrder(s.rows).join(",")}`,
  );
  const expectedLevelOrder = [...s.rows]
    .toSorted((a, b) => {
      const rank = s1Rank(a.state) - s1Rank(b.state);
      if (rank !== 0) {
        return rank;
      }
      const ratio = s1Ratio(a, a.quantity) - s1Ratio(b, b.quantity);
      if (ratio !== 0) {
        return ratio;
      }
      return a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
    })
    .map(({ id }) => id);
  const levelIds = s.rowsLevel.map(({ id }) => id);
  assert(
    JSON.stringify(expectedLevelOrder) === JSON.stringify(levelIds),
    "s1-level-order",
    `${levelIds.join(",")} vs ${expectedLevelOrder.join(",")}`,
  );
  assert(
    JSON.stringify(s.pagesLevel) ===
      JSON.stringify([
        levelIds.slice(0, 2),
        levelIds.slice(2, 4),
        levelIds.slice(4, 6),
      ]),
    "s1-level-pages",
    JSON.stringify(s.pagesLevel),
  );
  assert(
    JSON.stringify(s.low.map(({ id }) => id)) ===
      JSON.stringify(levelIds.filter((id) => s.rowsLevel.find((row) => row.id === id)?.state === "low")),
    "s1-low-filter",
    s.low.map(({ id }) => id).join(","),
  );
  assert(
    JSON.stringify(s.out.map(({ id }) => id)) ===
      JSON.stringify(levelIds.filter((id) => s.rowsLevel.find((row) => row.id === id)?.state === "out")),
    "s1-out-filter",
    s.out.map(({ id }) => id).join(","),
  );
  const facetsExpected = s1ExpectedFacets(s.rows);
  assert(
    Bun.deepEquals(s.facets, facetsExpected),
    "s1-facets-exact",
    `${JSON.stringify(s.facets)} vs ${JSON.stringify(facetsExpected)}`,
  );
  assert(
    Bun.deepEquals(s.facetsNever, {
      openOrders: 0,
      owner: { product: 0, shared: 0 },
      reserved: 0,
      restock: { low: 0, out: 0 },
      sale: { idle: 0, selling: 0 },
      state: { all: 0, low: 0, out: 0 },
      unused: 0,
    }),
    "s1-facets-never-zero",
    JSON.stringify(s.facetsNever),
  );
  const fixtureLocations = [
    s.fixtures.mainId,
    s.fixtures.secondId,
    s.fixtures.targetId,
    s.fixtures.neverId,
  ];
  const locationIds = s.locations.map(({ id }) => id);
  assert(
    locationIds[0] === s.fixtures.mainId &&
      new Set(locationIds).size === locationIds.length &&
      locationIds.every((id) => fixtureLocations.includes(id)) &&
      locationIds.includes(s.fixtures.secondId) &&
      locationIds.includes(s.fixtures.neverId),
    "s1-locations-present",
    locationIds.join(","),
  );
  assert(
    s.locationRows[s.fixtures.neverId]?.length === 0,
    "s1-never-location-empty",
    JSON.stringify(s.locationRows[s.fixtures.neverId]),
  );
  assert(
    Object.keys(s.locationRows).toSorted().join(",") ===
      locationIds.toSorted().join(","),
    "s1-location-rows-keys",
    Object.keys(s.locationRows).join(","),
  );
  const levelProblems: string[] = [];
  for (const row of s.rows) {
    const entries = s.levels[row.id] ?? [];
    if (
      JSON.stringify(entries.map(({ locationId }) => locationId)) !==
      JSON.stringify(locationIds)
    ) {
      levelProblems.push(`${row.id}: locations mismatch`);
    }
    for (const entry of entries) {
      const location = s.locations.find(({ id }) => id === entry.locationId);
      if (!location || location.name !== entry.locationName) {
        levelProblems.push(`${row.id}: name ${entry.locationName}`);
      }
      if (
        entry.onHand < 0 ||
        entry.reserved < 0 ||
        entry.onHand < entry.reserved ||
        entry.quantity !== entry.onHand - entry.reserved
      ) {
        levelProblems.push(
          `${row.id}@${entry.locationId}: ${entry.onHand}/${entry.reserved}/${entry.quantity}`,
        );
      }
      if (
        entry.locationId === s.fixtures.neverId &&
        (entry.onHand !== 0 || entry.reserved !== 0 || entry.quantity !== 0)
      ) {
        levelProblems.push(`${row.id}@never: ${entry.onHand}`);
      }
    }
    const sumOnHand = entries.reduce((sum, entry) => sum + entry.onHand, 0);
    const sumReserved = entries.reduce((sum, entry) => sum + entry.reserved, 0);
    const sumQuantity = entries.reduce((sum, entry) => sum + entry.quantity, 0);
    if (
      sumOnHand !== row.quantity + row.reserved ||
      sumReserved !== row.reserved ||
      sumQuantity !== row.quantity
    ) {
      levelProblems.push(
        `${row.id}: sums ${sumOnHand}/${sumReserved}/${sumQuantity} vs ${row.quantity + row.reserved}/${row.reserved}/${row.quantity}`,
      );
    }
  }
  assert(
    levelProblems.length === 0,
    "s1-levels-exact",
    levelProblems.join("; "),
  );
  const locationProblems: string[] = [];
  for (const locationId of locationIds) {
    const rows = s.locationRows[locationId] ?? [];
    const seen = new Set<string>();
    for (const row of rows) {
      if (seen.has(row.id)) {
        locationProblems.push(`${locationId}: duplicate ${row.id}`);
      }
      seen.add(row.id);
      const entry = (s.levels[row.id] ?? []).find(
        ({ locationId: at }) => at === locationId,
      );
      if (!entry) {
        locationProblems.push(`${locationId}: ${row.id} missing level`);
        continue;
      }
      if (
        row.quantity !== entry.quantity ||
        row.reserved !== entry.reserved ||
        row.state !== s1ExpectedState(row, entry.quantity)
      ) {
        locationProblems.push(
          `${locationId}: ${row.id} ${row.quantity}/${row.reserved}/${row.state} vs ${entry.quantity}/${entry.reserved}`,
        );
      }
    }
    const locationOrder = [...rows]
      .toSorted((a, b) => {
        const rank = s1Rank(a.state) - s1Rank(b.state);
        if (rank !== 0) {
          return rank;
        }
        const ratio = s1Ratio(a, a.quantity) - s1Ratio(b, b.quantity);
        if (ratio !== 0) {
          return ratio;
        }
        return a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
      })
      .map(({ id }) => id);
    if (JSON.stringify(locationOrder) !== JSON.stringify(rows.map(({ id }) => id))) {
      locationProblems.push(`${locationId}: order`);
    }
    if (
      locationId === s.fixtures.mainId &&
      JSON.stringify(rows.map(({ id }) => id).toSorted()) !==
        JSON.stringify(fixtureIds)
    ) {
      locationProblems.push(`${locationId}: not all stocks`);
    }
  }
  assert(
    locationProblems.length === 0,
    "s1-location-lists-exact",
    locationProblems.join("; "),
  );
};

const choicesS0 = (s: S0Snap, step: number): Choice<Act>[] => {
  const acts: Choice<Act>[] = [];
  const draft = s.rows.find(({ id }) => id === s.fixtures.draftMain.id);
  if (draft) {
    acts.push(
      choice<Act>(
        {
          op: "toggleStatus",
          productId: draft.id,
          s: 0,
          status: draft.status === "DRAFT" ? "PUBLISHED" : "DRAFT",
          version: draft.version,
        },
        2,
      ),
    );
  }
  const low = s.rows.find(({ id }) => id === s.fixtures.lowMain.id);
  if (low) {
    acts.push(
      choice<Act>(
        {
          amount: low.priceMin === 500 ? 700 : 500,
          op: "price",
          productId: low.id,
          s: 0,
          storeId: s.roles.storeAId,
          variantId: s.fixtures.lowMain.variantId,
          version: low.version,
        },
        2,
      ),
    );
  }
  if (draft) {
    acts.push(
      choice<Act>(
        {
          amount: draft.priceMin === 500 ? 900 : 500,
          op: "price",
          productId: draft.id,
          s: 0,
          storeId: s.roles.storeAId,
          variantId: s.fixtures.draftMain.variantId,
          version: draft.version,
        },
        1,
      ),
    );
  }
  const tracked: S0ProductKey[] = [
    "inMain",
    "lowMain",
    "outOne",
    "outTwo",
    "draftMain",
    "removed",
  ];
  const key = tracked[step % tracked.length] as S0ProductKey;
  const inventoryId = s.fixtures[key].inventoryId;
  if (inventoryId) {
    acts.push(
      choice<Act>(
        {
          delta: step % 2 === 0 ? 5 : -1,
          inventoryId,
          op: "adjust",
          s: 0,
        },
        2,
      ),
    );
    acts.push(
      choice<Act>(
        {
          inventoryId,
          lowStockAt: step % 2 === 0 ? 1 : 8,
          op: "threshold",
          s: 0,
        },
        1,
      ),
    );
    acts.push(
      choice<Act>(
        {
          from: s.roles.mainId,
          inventoryId,
          op: "transfer",
          quantity: 1,
          s: 0,
          to: s.roles.secondId,
        },
        2,
      ),
    );
  }
  const poolOptions = [
    [s.roles.mainId],
    [s.roles.secondId],
    [s.roles.mainId, s.roles.secondId],
  ];
  const current = s.poolLocations;
  const found = poolOptions.findIndex(
    (option) => JSON.stringify(option) === JSON.stringify(current),
  );
  const next = poolOptions[(found + 1 + poolOptions.length) % poolOptions.length];
  if (next) {
    acts.push(
      choice<Act>(
        {
          locations: next,
          op: "pool",
          s: 0,
          stockPoolId: s.roles.poolAId,
        },
        1,
      ),
    );
  }
  const removed = s.rows.find(({ id }) => id === s.fixtures.removed.id);
  if (removed) {
    acts.push(
      choice<Act>(
        {
          add: removed.carried === false,
          op: "assort",
          productId: removed.id,
          s: 0,
          storeId: s.roles.storeAId,
        },
        1,
      ),
    );
  }
  acts.push(choice<Act>({ buyer: 0, op: "checkout", s: 0 }, 2));
  acts.push(choice<Act>({ buyer: 1, op: "checkout", s: 0 }, 2));
  const pending = s.orders.find(({ status }) => status === "PENDING");
  if (pending) {
    acts.push(
      choice<Act>({ op: "cancel", orderId: pending.id, s: 0 }, 2),
    );
  }
  return acts;
};

const choicesS1 = (s: S1Snap, step: number): Choice<Act>[] => {
  const acts: Choice<Act>[] = [];
  const keys: S1StockKey[] = ["out", "tenth", "half", "plenty", "short"];
  const key = keys[step % keys.length] as S1StockKey;
  const stockId = s.fixtures.stocks[key];
  const levels = s.levels[stockId] ?? [];
  const at = (locationId: string) =>
    levels.find((entry) => entry.locationId === locationId);
  const main = at(s.fixtures.mainId);
  const second = at(s.fixtures.secondId);
  const targetExists = s.locations.some(
    ({ id }) => id === s.fixtures.targetId,
  );
  const target = targetExists ? at(s.fixtures.targetId) : undefined;
  acts.push(
    choice<Act>(
      {
        delta: step % 2 === 0 ? 5 : -1,
        locationId: s.fixtures.mainId,
        op: "adjust",
        s: 1,
        stockId,
      },
      2,
    ),
  );
  acts.push(
    choice<Act>(
      {
        count: (step * 3) % 7,
        locationId: s.fixtures.mainId,
        op: "count",
        s: 1,
        stockId,
      },
      2,
    ),
  );
  acts.push(
    choice<Act>(
      {
        count: (step * 2) % 5,
        locationId: s.fixtures.secondId,
        op: "count",
        s: 1,
        stockId,
      },
      1,
    ),
  );
  if (main && main.quantity > 0) {
    acts.push(
      choice<Act>(
        {
          from: s.fixtures.mainId,
          op: "transfer",
          quantity: 1,
          s: 1,
          stockId,
          to: s.fixtures.secondId,
        },
        2,
      ),
    );
    if (target) {
      acts.push(
        choice<Act>(
          {
            from: s.fixtures.mainId,
            op: "transfer",
            quantity: 1,
            s: 1,
            stockId,
            to: s.fixtures.targetId,
          },
          2,
        ),
      );
    }
  }
  if (second && second.quantity > 0) {
    acts.push(
      choice<Act>(
        {
          from: s.fixtures.secondId,
          op: "transfer",
          quantity: 1,
          s: 1,
          stockId,
          to: s.fixtures.mainId,
        },
        1,
      ),
    );
  }
  if (target) {
    const allEmpty = Object.values(s.fixtures.stocks).every((id) => {
      const entry = (s.levels[id] ?? []).find(
        ({ locationId }) => locationId === s.fixtures.targetId,
      );
      return !entry || (entry.onHand === 0 && entry.reserved === 0);
    });
    if (allEmpty) {
      acts.push(
        choice<Act>(
          {
            locationId: s.fixtures.targetId,
            op: "deleteTarget",
            s: 1,
          },
          2,
        ),
      );
    }
  }
  return acts;
};

export default test<Act, {}, { world: typeof world }>({
  id: "store-stock-list-races",
  maxSteps: 14,
  concurrency: 2,
  hosts: { world },
  cover: { s0: 0, s1: 0 },
  state: () => ({}),
  choices(w): Choice<Act>[] {
    if (w.step >= 5) {
      return [];
    }
    const scenario = scenarioOf(w.seed);
    const s = w.snapshots.world;
    if (s.scenario !== scenario) {
      return [];
    }
    return s.scenario === 0 ? choicesS0(s, w.step) : choicesS1(s, w.step);
  },
  act(w, a) {
    w.hosts.world.send(a);
  },
  check(w) {
    const s = w.snapshots.world;
    w.collect(s.scenario === 0 ? "s0" : "s1");
    if (s.scenario === 0) {
      checkS0(s);
    } else {
      checkS1(s);
    }
  },
});
