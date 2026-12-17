import type { Choice } from "@anomaly/tear/mbt";

import { testDb } from "../tear/harness";
import { installStubs } from "../tear/stubs";

const { treaty } = await import("@elysia/eden");
const { inventoryRouter } = await import("@rechop/server/modules/inventories");
const { locationRouter, stockPoolRouter } = await import(
  "@rechop/server/modules/locations"
);
const { ordersRouter } = await import("@rechop/server/modules/orders");
const { productsRouter } = await import("@rechop/server/modules/products");
const { storeRouter } = await import("@rechop/server/modules/stores");
const { PUBLIC_ORIGIN_HEADER } = await import("@rechop/server/client");
const { originOf } = await import("@rechop/server/lib/hosts/origins");
const mbt = await import("@anomaly/tear/mbt");
const { choice, host, test } = mbt;
const assert: typeof mbt.assert = mbt.assert;
const {
  LOCALE,
  createMember,
  createSession,
  createTestCategory,
  file,
  mockStripe,
  mockUtapi,
  named,
  shippingAddress,
  translated,
} = await import("../utils/helper");
const { serveDomains } = await import("../utils/stores");
const {
  allocationDrift,
  bundleStockDrift,
  levelDrift,
  listingDrift,
  orderNumberDrift,
  priceListListingDrift,
  reservedDrift,
  storeStockDrift,
  unusedPriceListDrift,
  usageDrift,
} = await import("../utils/drift");

const cumin = `${import.meta.dir}/../public/cumin.webp`;
let openSequence = 0;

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

async function ready() {
  await mockStripe();
  await mockUtapi();
  const [first, second] = await Promise.all([
    createSession(testDb, "customer"),
    createSession(testDb, "customer"),
  ]);
  const buyerCookies: [string, string] = [first.cookie, second.cookie];
  return {
    buyerCookies,
    visitor: treaty(storeRouter),
  };
}

type Base = Awaited<ReturnType<typeof ready>>;

const adminApis = (base: Base, cookie: string) => {
  const headers = { cookie };
  return {
    ...base,
    products: treaty(productsRouter, { headers }),
    stores: treaty(storeRouter, { headers }),
    locations: treaty(locationRouter, { headers }),
    inventories: treaty(inventoryRouter, { headers }),
    pools: treaty(stockPoolRouter, { headers })["stock-pools"],
    orders: treaty(ordersRouter, { headers }),
  };
};

type Ctx = ReturnType<typeof adminApis>;

let readyPromise: ReturnType<typeof ready> | undefined;
const ensureReady = () => {
  readyPromise ??= ready();
  return readyPromise;
};

interface TransferAct {
  from: string;
  inventoryId: string;
  op: "transfer";
  quantity: number;
  to: string;
}

interface PatchPoolAct {
  locations: string[];
  op: "patchPool";
  poolId: string;
}

interface MoveStoreAct {
  op: "moveStore";
  stockPoolId: string;
  which: "s1" | "s2";
}

interface BuyAct {
  buyer: 0 | 1;
  op: "buy";
  variantId: string;
  which: "s1" | "s2";
}

interface CancelAct {
  op: "cancel";
  orderId: string;
}

interface SetCarriedAct {
  carry: boolean;
  op: "setCarried";
  productId: string;
}

interface SetLowAct {
  inventoryId: string;
  op: "setLow";
  value: number;
}

type Act =
  | TransferAct
  | PatchPoolAct
  | MoveStoreAct
  | BuyAct
  | CancelAct
  | SetCarriedAct
  | SetLowAct;

interface Reply {
  code: string | null;
  status: number;
}

interface Level {
  left: number;
  locationId: string;
  onHand: number;
  reserved: number;
}

interface InventorySnap {
  available: number;
  id: string;
  lowStockAt: number;
  reserved: number;
}

interface StoreSnap {
  assortment: string;
  exceptions: number;
  id: string;
  stockPoolId: string;
}

interface AdminRow {
  carried: boolean | null;
  id: string;
  kind: string;
  lowestAvailable: number | null;
  lowestLowStockAt: number | null;
  priceMax: number | null;
  priceMin: number | null;
  status: string;
  stockCount: number;
  stockState: string | null;
  totalStock: number | null;
}

interface PublicRow {
  id: string;
  priceMax: number | null;
  priceMin: number | null;
  stockState: string;
}

interface PublicSingle {
  optionStates: [string, string][];
  status: number;
  stockState: string | null;
  variantStates: [string, string][];
}

interface FacetSnap {
  category: [string, number][];
  kind: { all: number; single: number; bundle: number };
  preparing: boolean;
  stats: {
    all: number;
    published: number;
    draft: number;
    low: number;
    out: number;
  };
  status: {
    all: number;
    published: number;
    draft: number;
    archived: number;
  };
  stock: { low: number; out: number; untracked: number };
}

interface OrderSnap {
  id: string;
  items: { variantId: string | null; quantity: number }[];
  status: string;
}

interface DriftSnap {
  allocation: string[];
  bundleStock: string[];
  level: string[];
  listing: string[];
  orderNumber: string[];
  priceListListing: { priceListId: string; productId: string }[];
  reserved: string[];
  storeStock: { key: string; expected: unknown; found: unknown }[];
  unusedPriceList: { id: string }[];
  usage: string[];
}

interface PaginationSnap {
  ascIds: string[];
  ascStates: (string | null)[];
  descIds: string[];
  descStates: (string | null)[];
  pageIds: string[];
}

interface S0Trial {
  aId: string;
  bId: string;
  categoryId: string;
  cookie: string;
  mainId: string;
  orders: { id: string }[];
  p: { productId: string; variantId: string; inventoryId: string };
  poolAId: string;
  poolBId: string;
  r: { productId: string; variantId: string; inventoryId: string };
  s1: { id: string; origin: string };
  s2: { id: string; origin: string };
  scenario: 0;
  word: string;
}

interface S1Trial {
  aId: string;
  bId: string;
  boxId: string;
  categoryId: string;
  component: { productId: string; variantId: string; inventoryId: string };
  cookie: string;
  mainId: string;
  orders: { id: string }[];
  pack: {
    productId: string;
    variantId: string;
    componentOptionId: string;
    boxOptionId: string;
  };
  poolAId: string;
  poolBId: string;
  s1: { id: string; origin: string };
  s2: { id: string; origin: string };
  scenario: 1;
  word: string;
}

interface S2Trial {
  aId: string;
  bId: string;
  categoryId: string;
  cookie: string;
  e1: { productId: string; variantId: string; inventoryId: string };
  mainId: string;
  orders: { id: string }[];
  p: { productId: string; variantId: string; inventoryId: string };
  pack: {
    productId: string;
    variantId: string;
    pOptionId: string;
    qOptionId: string;
  };
  poolAId: string;
  poolBId: string;
  q: { productId: string; variantId: string; inventoryId: string };
  s1: { id: string; origin: string };
  s2: { id: string; origin: string };
  scenario: 2;
  word: string;
}

type Trial = S0Trial | S1Trial | S2Trial;

interface S0Snap {
  admin: { s1: AdminRow[]; s2: AdminRow[] };
  drifts: DriftSnap;
  facets: { s1: FacetSnap; s2: FacetSnap };
  inventories: Record<"p" | "r", InventorySnap>;
  levels: Record<"p" | "r", Level[]>;
  orders: OrderSnap[];
  pools: Record<string, string[]>;
  publicList: { s1: PublicRow[]; s2: PublicRow[] };
  publicSingle: {
    s1: Record<"p" | "r", PublicSingle>;
    s2: Record<"p" | "r", PublicSingle>;
  };
  roles: {
    locationIds: string[];
    mainId: string;
    aId: string;
    bId: string;
    poolAId: string;
    poolBId: string;
    s1Id: string;
    s2Id: string;
    categoryId: string;
    inventories: { p: string; r: string };
    products: { p: string; r: string };
    variants: { p: string; r: string };
  };
  scenario: 0;
  stores: { s1: StoreSnap; s2: StoreSnap };
}

interface S1Snap {
  admin: { s1: AdminRow[]; s2: AdminRow[] };
  drifts: DriftSnap;
  facets: { s1: FacetSnap; s2: FacetSnap };
  inventories: Record<"component" | "box", InventorySnap>;
  levels: Record<"component" | "box", Level[]>;
  orders: OrderSnap[];
  pools: Record<string, string[]>;
  publicList: { s1: PublicRow[]; s2: PublicRow[] };
  publicSingle: {
    s1: Record<"component" | "pack", PublicSingle>;
    s2: Record<"component" | "pack", PublicSingle>;
  };
  roles: {
    locationIds: string[];
    mainId: string;
    aId: string;
    bId: string;
    poolAId: string;
    poolBId: string;
    s1Id: string;
    s2Id: string;
    categoryId: string;
    inventories: { component: string; box: string };
    products: { component: string; pack: string };
    variants: { component: string; pack: string };
    options: { component: string; box: string };
  };
  scenario: 1;
  stores: { s1: StoreSnap; s2: StoreSnap };
}

interface S2Snap {
  admin: { s1: AdminRow[]; s2: AdminRow[] };
  drifts: DriftSnap;
  facets: { s1: FacetSnap; s2: FacetSnap };
  inventories: Record<"p" | "q" | "e1", InventorySnap>;
  levels: Record<"p" | "q" | "e1", Level[]>;
  orders: OrderSnap[];
  pagination: PaginationSnap;
  pools: Record<string, string[]>;
  publicList: { s1: PublicRow[]; s2: PublicRow[] };
  publicSingle: {
    s1: Record<"e1" | "pack", PublicSingle>;
    s2: Record<"e1" | "pack", PublicSingle>;
  };
  roles: {
    locationIds: string[];
    mainId: string;
    aId: string;
    bId: string;
    poolAId: string;
    poolBId: string;
    s1Id: string;
    s2Id: string;
    categoryId: string;
    inventories: { p: string; q: string; e1: string };
    products: { p: string; q: string; e1: string; pack: string };
    variants: { p: string; q: string; e1: string; pack: string };
    options: { p: string; q: string };
  };
  scenario: 2;
  stores: { s1: StoreSnap; s2: StoreSnap };
}

type Snap = S0Snap | S1Snap | S2Snap;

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

const statusOf = (result: unknown): number => {
  const typed = result as {
    status?: unknown;
    error?: { status?: unknown } | null;
  };
  if (typeof typed.status === "number") {
    return typed.status;
  }
  if (typeof typed.error?.status === "number") {
    return typed.error.status;
  }
  return 0;
};

const makeStore = async (
  c: Ctx,
  handle: string,
  poolId: string,
  prices: { shareWith: string } | undefined,
  assortment?: "ALL" | "SELECTED",
) => {
  const { data, error } = await c.stores.stores.post({
    name: `Shop ${handle}`,
    handle,
    locales: [LOCALE],
    defaultLocale: LOCALE,
    currency: "EUR",
    prices: prices ?? {},
    stockPoolId: poolId,
    ...(assortment ? { assortment } : {}),
  });
  if (error || !data) {
    throw new Error(`store ${handle}: ${JSON.stringify(error)}`);
  }
  return data;
};

const makeSingle = async (
  c: Ctx,
  options: {
    categoryId: string;
    name: string;
    locationId: string;
    price: number;
    storeId: string;
    quantity: number;
    lowStockAt: number;
  },
) => {
  const { data, error } = await c.products.products.post({
    translations: translated(options.name),
    status: "PUBLISHED",
    categoryId: options.categoryId,
    images: [{ position: 0, file: file(cumin) }],
    locationId: options.locationId,
    inventories: [
      {
        ref: "st",
        name: `${options.name} stock`,
        dimension: "COUNT",
        quantity: options.quantity,
        lowStockAt: options.lowStockAt,
      },
    ],
    variants: [
      {
        prices: [{ storeId: options.storeId, amount: options.price }],
        attributeValueIds: [],
        stock: [{ ref: "st", quantityPerUnit: 1 }],
      },
    ],
  });
  if (error || !data) {
    throw new Error(`product ${options.name}: ${JSON.stringify(error)}`);
  }
  if (data.kind !== "SINGLE") {
    throw new Error(`expected a single product for ${options.name}`);
  }
  const [inventory] = data.inventories;
  const [variant] = data.variants;
  if (!(inventory && variant)) {
    throw new Error(`missing stock for ${options.name}`);
  }
  return {
    productId: data.id,
    variantId: variant.id,
    inventoryId: inventory.id,
  };
};

const moveStock = async (
  c: Ctx,
  inventoryId: string,
  from: string,
  to: string,
  quantity: number,
) => {
  const { error } = await c.inventories
    .inventories({ id: inventoryId })
    .transfers.post({ from, to, quantity });
  if (error) {
    throw new Error(`initial transfer: ${JSON.stringify(error)}`);
  }
};

const readStoreSnap = async (
  c: Ctx,
  storeId: string,
): Promise<StoreSnap> => {
  const { data, error } = await c.stores.stores({ storeId }).get();
  if (error || !data) {
    throw new Error(`store ${storeId}: ${JSON.stringify(error)}`);
  }
  return {
    id: data.id,
    stockPoolId: data.stockPoolId,
    assortment: data.assortment,
    exceptions: data.exceptions,
  };
};

const readPoolSnaps = async (c: Ctx, ids: string[]) => {
  const entries = await Promise.all(
    ids.map(async (id) => {
      const { data, error } = await c.pools({ stockPoolId: id }).get();
      if (error || !data) {
        throw new Error(`pool ${id}: ${JSON.stringify(error)}`);
      }
      return [id, data.locations] as const;
    }),
  );
  return Object.fromEntries(entries);
};

const readInventorySnap = async (
  c: Ctx,
  id: string,
): Promise<InventorySnap> => {
  const { data, error } = await c.inventories.inventories({ id }).get();
  if (error || !data) {
    throw new Error(`inventory ${id}: ${JSON.stringify(error)}`);
  }
  return {
    id: data.id,
    available: data.quantity,
    reserved: data.reserved,
    lowStockAt: data.lowStockAt,
  };
};

const readLevels = async (
  c: Ctx,
  id: string,
  allowed: Set<string>,
): Promise<Level[]> => {
  const { data, error } = await c.inventories.inventories({ id }).levels.get();
  if (error || !data) {
    throw new Error(`levels ${id}: ${JSON.stringify(error)}`);
  }
  return data
    .filter((row) => allowed.has(row.locationId))
    .map((row) => ({
      locationId: row.locationId,
      onHand: row.onHand,
      reserved: row.reserved,
      left: row.quantity,
    }));
};

const readInventoryData = async (
  c: Ctx,
  ids: Record<string, string>,
  allowed: Set<string>,
) => {
  const entries = await Promise.all(
    Object.entries(ids).map(async ([key, id]) => {
      const [inventory, levels] = await Promise.all([
        readInventorySnap(c, id),
        readLevels(c, id, allowed),
      ]);
      return [key, { inventory, levels }] as const;
    }),
  );
  return Object.fromEntries(entries);
};

const readAdminRows = async (
  c: Ctx,
  storeId: string,
  ids: string[],
): Promise<AdminRow[]> => {
  const { data, error } = await c.products.products.get({
    query: { locale: LOCALE, storeId, ids, take: 100 },
  });
  if (error || !data) {
    throw new Error(`admin products ${storeId}: ${JSON.stringify(error)}`);
  }
  return data
    .map((row) => ({
      id: row.id,
      status: row.status,
      kind: row.kind,
      stockState: row.stockState,
      totalStock: row.totalStock,
      lowestAvailable: row.lowestStock?.available ?? null,
      lowestLowStockAt: row.lowestStock?.lowStockAt ?? null,
      carried: row.carried,
      priceMin: row.priceMin,
      priceMax: row.priceMax,
      stockCount: row.stockCount,
    }))
    .toSorted((a, b) => a.id.localeCompare(b.id));
};

const readPublicRows = async (
  c: Ctx,
  storeId: string,
  ids: string[],
): Promise<PublicRow[]> => {
  const { data, error } = await c.visitor
    .stores({ storeId })
    .products.get({ query: { locale: LOCALE, ids, take: 100 } });
  if (error || !data) {
    throw new Error(`public products ${storeId}: ${JSON.stringify(error)}`);
  }
  return data
    .map((row) => ({
      id: row.id,
      stockState: row.stockState,
      priceMin: row.priceMin,
      priceMax: row.priceMax,
    }))
    .toSorted((a, b) => a.id.localeCompare(b.id));
};

const readPublicSingle = async (
  c: Ctx,
  storeId: string,
  productId: string,
): Promise<PublicSingle> => {
  const result = await c.visitor
    .stores({ storeId })
    .products({ id: productId })
    .get({ query: { locale: LOCALE } });
  if (result.error || !result.data) {
    return {
      status: statusOf(result),
      stockState: null,
      variantStates: [],
      optionStates: [],
    };
  }
  const view = result.data as unknown as {
    stockState?: string;
    variants?: {
      id: string;
      stockState?: string;
      slots?: { options?: { id: string; stockState?: string }[] }[];
    }[];
  };
  const variantStates = (view.variants ?? []).map(
    (variant) =>
      [variant.id, variant.stockState ?? "MISSING"] as [string, string],
  );
  const optionStates = (view.variants ?? []).flatMap((variant) =>
    (variant.slots ?? []).flatMap((slot) =>
      (slot.options ?? []).map(
        (option) =>
          [option.id, option.stockState ?? "MISSING"] as [string, string],
      ),
    ),
  );
  return {
    status: statusOf(result),
    stockState: view.stockState ?? null,
    variantStates: variantStates.toSorted(([a], [b]) => a.localeCompare(b)),
    optionStates: optionStates.toSorted(([a], [b]) => a.localeCompare(b)),
  };
};

const readPublicSingles = async (
  c: Ctx,
  storeId: string,
  ids: Record<string, string>,
) => {
  const entries = await Promise.all(
    Object.entries(ids).map(async ([key, id]) => {
      const single = await readPublicSingle(c, storeId, id);
      return [key, single] as const;
    }),
  );
  return Object.fromEntries(entries);
};

const readFacets = async (
  c: Ctx,
  storeId: string,
): Promise<FacetSnap> => {
  const { data, error } = await c.products.products.facets.get({
    query: { locale: LOCALE, storeId },
  });
  if (error || !data) {
    throw new Error(`facets ${storeId}: ${JSON.stringify(error)}`);
  }
  return {
    preparing: data.preparing,
    status: {
      all: data.status.ALL.count,
      published: data.status.PUBLISHED.count,
      draft: data.status.DRAFT.count,
      archived: data.status.ARCHIVED.count,
    },
    kind: {
      all: data.kind.ALL.count,
      single: data.kind.SINGLE.count,
      bundle: data.kind.BUNDLE.count,
    },
    stock: {
      low: data.stock.low.count,
      out: data.stock.out.count,
      untracked: data.stock.untracked.count,
    },
    stats: {
      all: data.stats.all.count,
      published: data.stats.published.count,
      draft: data.stats.draft.count,
      low: data.stats.low.count,
      out: data.stats.out.count,
    },
    category: Object.entries(data.category)
      .map(([id, counted]) => [id, counted.count] as [string, number])
      .toSorted(([a], [b]) => a.localeCompare(b)),
  };
};

const readOrders = async (
  c: Ctx,
  orders: { id: string }[],
): Promise<OrderSnap[]> => {
  const rows = await Promise.all(
    orders.map(async ({ id }) => {
      const { data, error } = await c.orders.orders({ id }).get();
      if (error || !data) {
        throw new Error(`order ${id}: ${JSON.stringify(error)}`);
      }
      return {
        id,
        status: data.status,
        items: data.items
          .map((item) => ({
            variantId: item.variantId ?? null,
            quantity: item.quantity,
          }))
          .toSorted((a, b) =>
            `${a.variantId}:${a.quantity}`.localeCompare(
              `${b.variantId}:${b.quantity}`,
            ),
          ),
      };
    }),
  );
  return rows.toSorted((a, b) => a.id.localeCompare(b.id));
};

const readDrifts = async (): Promise<DriftSnap> => {
  const [
    allocation,
    bundleStock,
    level,
    listing,
    orderNumber,
    priceListListing,
    reserved,
    storeStock,
    unusedPriceList,
    usage,
  ] = await Promise.all([
    allocationDrift(testDb),
    bundleStockDrift(testDb),
    levelDrift(testDb),
    listingDrift(testDb),
    orderNumberDrift(testDb),
    priceListListingDrift(testDb),
    reservedDrift(testDb),
    storeStockDrift(testDb),
    unusedPriceListDrift(testDb),
    usageDrift(testDb),
  ]);
  return {
    allocation,
    bundleStock,
    level,
    listing,
    orderNumber,
    priceListListing,
    reserved,
    storeStock,
    unusedPriceList,
    usage,
  };
};

const readStockSort = async (
  c: Ctx,
  storeId: string,
  ids: string[],
  sortDir: "asc" | "desc",
  skip: number,
  take: number,
) => {
  const { data, error } = await c.products.products.get({
    query: {
      locale: LOCALE,
      storeId,
      ids,
      take,
      skip,
      sortBy: "stock",
      sortDir,
    },
  });
  if (error || !data) {
    throw new Error(`stock sort ${storeId}: ${JSON.stringify(error)}`);
  }
  return {
    ids: data.map((row) => row.id),
    states: data.map((row) => row.stockState),
  };
};

const readPagination = async (
  c: Ctx,
  storeId: string,
  ids: string[],
): Promise<PaginationSnap> => {
  const [asc, desc, page0, page1] = await Promise.all([
    readStockSort(c, storeId, ids, "asc", 0, 100),
    readStockSort(c, storeId, ids, "desc", 0, 100),
    readStockSort(c, storeId, ids, "asc", 0, 2),
    readStockSort(c, storeId, ids, "asc", 2, 2),
  ]);
  return {
    ascIds: asc.ids,
    ascStates: asc.states,
    descIds: desc.ids,
    descStates: desc.states,
    pageIds: [...page0.ids, ...page1.ids],
  };
};

const world = host<Trial, Act, Reply, Snap>({
  open: async (ctx) => {
      installStubs();
    const base = await ensureReady();
    const member = await createMember(testDb);
    const c = adminApis(base, member.cookie);
    const current = openSequence;
    openSequence += 1;
    const suffix = `${suffixOf(ctx.seed)}${lettersOf(current)}`;
    const word = suffix;
    const scenario = scenarioOf(ctx.seed);

    const start = await c.locations.locations.get();
    const main = start.data?.[0];
    if (start.error || !main) {
      throw new Error(`locations: ${JSON.stringify(start.error)}`);
    }
    const [locA, locB] = await Promise.all([
      c.locations.locations.post({ name: `${word} loc a` }),
      c.locations.locations.post({ name: `${word} loc b` }),
    ]);
    const a = locA.data;
    const b = locB.data;
    if (locA.error || !a || locB.error || !b) {
      throw new Error(`new locations: ${JSON.stringify(locA.error)}`);
    }
    const [poolARes, poolBRes] = await Promise.all([
      c.pools.post({ name: `${word} pool a`, locations: [a.id] }),
      c.pools.post({ name: `${word} pool b`, locations: [b.id] }),
    ]);
    const poolA = poolARes.data;
    const poolB = poolBRes.data;
    if (poolARes.error || !poolA || poolBRes.error || !poolB) {
      throw new Error(`pools: ${JSON.stringify(poolARes.error)}`);
    }

    if (scenario === 0) {
      const [s1, category] = await Promise.all([
        makeStore(c, `shop-${suffix}-a`, poolA.id, undefined),
        createTestCategory({ testDb, organizationId: member.organizationId }),
      ]);
      const [p, r] = await Promise.all([
        makeSingle(c, {
          categoryId: category.id,
          name: `${word} poivre`,
          locationId: main.id,
          price: 1000,
          storeId: s1.id,
          quantity: 7,
          lowStockAt: 2,
        }),
        makeSingle(c, {
          categoryId: category.id,
          name: `${word} cumin`,
          locationId: main.id,
          price: 1100,
          storeId: s1.id,
          quantity: 3,
          lowStockAt: 2,
        }),
      ]);
      await Promise.all([
        moveStock(c, p.inventoryId, main.id, a.id, 4),
        moveStock(c, p.inventoryId, main.id, b.id, 2),
      ]);
      const s2 = await makeStore(
        c,
        `shop-${suffix}-b`,
        poolB.id,
        { shareWith: s1.id },
        "ALL",
      );
      const domain1 = `${s1.handle}.example.com`;
      const domain2 = `${s2.handle}.example.com`;
      await serveDomains(testDb, s1.id, { add: [domain1] });
      await serveDomains(testDb, s2.id, { add: [domain2] });
      return {
        scenario: 0,
        cookie: member.cookie,
        word,
        categoryId: category.id,
        mainId: main.id,
        aId: a.id,
        bId: b.id,
        poolAId: poolA.id,
        poolBId: poolB.id,
        s1: { id: s1.id, origin: originOf(domain1) },
        s2: { id: s2.id, origin: originOf(domain2) },
        p,
        r,
        orders: [],
      };
    }

    if (scenario === 1) {
      const [s1, category, boxResponse] = await Promise.all([
        makeStore(c, `shop-${suffix}-a`, poolA.id, undefined),
        createTestCategory({ testDb, organizationId: member.organizationId }),
        c.inventories.inventories.post({
          name: `${word} boite`,
          dimension: "COUNT",
          quantity: 6,
          lowStockAt: 2,
          locationId: main.id,
        }),
      ]);
      const box = boxResponse.data;
      if (boxResponse.error || !box) {
        throw new Error(`box stock: ${JSON.stringify(boxResponse.error)}`);
      }
      const component = await makeSingle(c, {
        categoryId: category.id,
        name: `${word} epice`,
        locationId: main.id,
        price: 800,
        storeId: s1.id,
        quantity: 7,
        lowStockAt: 2,
      });
      await Promise.all([
        moveStock(c, component.inventoryId, main.id, a.id, 4),
        moveStock(c, component.inventoryId, main.id, b.id, 2),
        moveStock(c, box.id, main.id, a.id, 4),
        moveStock(c, box.id, main.id, b.id, 1),
      ]);
      const packResponse = await c.products.products.post({
        kind: "BUNDLE",
        translations: translated(`${word} coffret`),
        status: "PUBLISHED",
        images: [{ position: 0, file: file(cumin) }],
        variants: [
          {
            prices: [{ storeId: s1.id, amount: 2000 }],
            names: named(`${word} coffret`),
            slots: [
              { quantity: 1, options: [{ variantId: component.variantId }] },
              { quantity: 1, options: [{ inventoryId: box.id }] },
            ],
          },
        ],
      });
      const packData = packResponse.data;
      if (packResponse.error || !packData || packData.kind !== "BUNDLE") {
        throw new Error(`pack: ${JSON.stringify(packResponse.error)}`);
      }
      const packVariant = packData.variants[0];
      const componentOption = packVariant?.slots[0]?.options[0];
      const boxOption = packVariant?.slots[1]?.options[0];
      if (!((packVariant && componentOption ) && boxOption)) {
        throw new Error("pack slots missing");
      }
      const s2 = await makeStore(
        c,
        `shop-${suffix}-b`,
        poolB.id,
        { shareWith: s1.id },
        "ALL",
      );
      const domain1 = `${s1.handle}.example.com`;
      const domain2 = `${s2.handle}.example.com`;
      await serveDomains(testDb, s1.id, { add: [domain1] });
      await serveDomains(testDb, s2.id, { add: [domain2] });
      return {
        scenario: 1,
        cookie: member.cookie,
        word,
        categoryId: category.id,
        mainId: main.id,
        aId: a.id,
        bId: b.id,
        poolAId: poolA.id,
        poolBId: poolB.id,
        s1: { id: s1.id, origin: originOf(domain1) },
        s2: { id: s2.id, origin: originOf(domain2) },
        component,
        boxId: box.id,
        pack: {
          productId: packData.id,
          variantId: packVariant.id,
          componentOptionId: componentOption.id,
          boxOptionId: boxOption.id,
        },
        orders: [],
      };
    }

    const [s1, category] = await Promise.all([
      makeStore(c, `shop-${suffix}-a`, poolA.id, undefined),
      createTestCategory({ testDb, organizationId: member.organizationId }),
    ]);
    const [p, q, e1] = await Promise.all([
      makeSingle(c, {
        categoryId: category.id,
        name: `${word} poivre`,
        locationId: main.id,
        price: 1000,
        storeId: s1.id,
        quantity: 6,
        lowStockAt: 2,
      }),
      makeSingle(c, {
        categoryId: category.id,
        name: `${word} curcuma`,
        locationId: main.id,
        price: 1100,
        storeId: s1.id,
        quantity: 5,
        lowStockAt: 2,
      }),
      makeSingle(c, {
        categoryId: category.id,
        name: `${word} muscade`,
        locationId: main.id,
        price: 900,
        storeId: s1.id,
        quantity: 4,
        lowStockAt: 2,
      }),
    ]);
    await Promise.all([
      moveStock(c, p.inventoryId, main.id, a.id, 4),
      moveStock(c, p.inventoryId, main.id, b.id, 2),
      moveStock(c, q.inventoryId, main.id, a.id, 2),
      moveStock(c, q.inventoryId, main.id, b.id, 3),
      moveStock(c, e1.inventoryId, main.id, a.id, 3),
    ]);
    const packResponse = await c.products.products.post({
      kind: "BUNDLE",
      translations: translated(`${word} coffret`),
      status: "PUBLISHED",
      images: [{ position: 0, file: file(cumin) }],
      variants: [
        {
          prices: [{ storeId: s1.id, amount: 2500 }],
          names: named(`${word} choix`),
          slots: [
            {
              quantity: 1,
              options: [
                { variantId: p.variantId },
                { variantId: q.variantId },
              ],
            },
          ],
        },
      ],
    });
    const packData = packResponse.data;
    if (packResponse.error || !packData || packData.kind !== "BUNDLE") {
      throw new Error(`pack: ${JSON.stringify(packResponse.error)}`);
    }
    const packVariant = packData.variants[0];
    const options = packVariant?.slots[0]?.options ?? [];
    const pOption = options.find(
      (option) => "variantId" in option && option.variantId === p.variantId,
    );
    const qOption = options.find(
      (option) => "variantId" in option && option.variantId === q.variantId,
    );
    if (!((packVariant && pOption ) && qOption)) {
      throw new Error("choice pack options missing");
    }
    const s2 = await makeStore(
      c,
      `shop-${suffix}-b`,
      poolB.id,
      { shareWith: s1.id },
      "SELECTED",
    );
    const allIds = [p.productId, q.productId, e1.productId, packData.id];
    const added = await c.stores.stores({ storeId: s2.id }).patch({
      products: { add: allIds },
    });
    if (added.error) {
      throw new Error(`selected add: ${JSON.stringify(added.error)}`);
    }
    const domain1 = `${s1.handle}.example.com`;
    const domain2 = `${s2.handle}.example.com`;
    await serveDomains(testDb, s1.id, { add: [domain1] });
    await serveDomains(testDb, s2.id, { add: [domain2] });
    return {
      scenario: 2,
      cookie: member.cookie,
      word,
      categoryId: category.id,
      mainId: main.id,
      aId: a.id,
      bId: b.id,
      poolAId: poolA.id,
      poolBId: poolB.id,
      s1: { id: s1.id, origin: originOf(domain1) },
      s2: { id: s2.id, origin: originOf(domain2) },
      p,
      q,
      e1,
      pack: {
        productId: packData.id,
        variantId: packVariant.id,
        pOptionId: pOption.id,
        qOptionId: qOption.id,
      },
      orders: [],
    };
  },

  act: async (trial, a) => {
    const c = adminApis(await ensureReady(), trial.cookie);
    if (a.op === "transfer") {
      const result = await c.inventories
        .inventories({ id: a.inventoryId })
        .transfers.post({ from: a.from, to: a.to, quantity: a.quantity });
      return {
        status: statusOf(result),
        code: errorCode((result as { error?: unknown }).error),
      };
    }
    if (a.op === "patchPool") {
      const result = await c
        .pools({ stockPoolId: a.poolId })
        .patch({ locations: a.locations });
      return {
        status: statusOf(result),
        code: errorCode((result as { error?: unknown }).error),
      };
    }
    if (a.op === "moveStore") {
      const storeId = trial[a.which].id;
      const result = await c.stores
        .stores({ storeId })
        .patch({ stockPoolId: a.stockPoolId });
      return {
        status: statusOf(result),
        code: errorCode((result as { error?: unknown }).error),
      };
    }
    if (a.op === "setCarried") {
      const storeId = trial.scenario === 0 ? trial.s1.id : trial.s2.id;
      const result = await c.stores
        .stores({ storeId })
        .patch({
          products: a.carry
            ? { add: [a.productId] }
            : { remove: [a.productId] },
        });
      return {
        status: statusOf(result),
        code: errorCode((result as { error?: unknown }).error),
      };
    }
    if (a.op === "setLow") {
      const result = await c.inventories
        .inventories({ id: a.inventoryId })
        .patch({ lowStockAt: a.value });
      return {
        status: statusOf(result),
        code: errorCode((result as { error?: unknown }).error),
      };
    }
    if (a.op === "cancel") {
      const result = await c.orders
        .orders({ id: a.orderId })
        .status.patch({ status: "CANCELLED" });
      return {
        status: statusOf(result),
        code: errorCode((result as { error?: unknown }).error),
      };
    }
    const origin = trial[a.which].origin;
    const result = await treaty(ordersRouter, {
      headers: {
        cookie: c.buyerCookies[a.buyer],
        [PUBLIC_ORIGIN_HEADER]: origin,
      },
    }).orders.checkout.post({
      items: [{ variantId: a.variantId, quantity: 1 }],
      shippingAddress,
      locale: LOCALE,
    });
    const orderId = result.data?.order?.id;
    if (orderId) {
      trial.orders.push({ id: orderId });
    }
    return {
      status: statusOf(result),
      code: errorCode((result as { error?: unknown }).error),
    };
  },

  observe: async (trial) => {
    const c = adminApis(await ensureReady(), trial.cookie);
    const allowed = new Set([trial.mainId, trial.aId, trial.bId]);
    if (trial.scenario === 0) {
      const productIds = {
        p: trial.p.productId,
        r: trial.r.productId,
      };
      const inventoryIds = {
        p: trial.p.inventoryId,
        r: trial.r.inventoryId,
      };
      const listIds = [trial.p.productId, trial.r.productId];
      const [
        storesArr,
        pools,
        inventoryData,
        adminArr,
        publicArr,
        singleS1,
        singleS2,
        facetsArr,
        orders,
        drifts,
      ] = await Promise.all([
        Promise.all([
          readStoreSnap(c, trial.s1.id),
          readStoreSnap(c, trial.s2.id),
        ]),
        readPoolSnaps(c, [trial.poolAId, trial.poolBId]),
        readInventoryData(c, inventoryIds, allowed),
        Promise.all([
          readAdminRows(c, trial.s1.id, listIds),
          readAdminRows(c, trial.s2.id, listIds),
        ]),
        Promise.all([
          readPublicRows(c, trial.s1.id, listIds),
          readPublicRows(c, trial.s2.id, listIds),
        ]),
        readPublicSingles(c, trial.s1.id, productIds),
        readPublicSingles(c, trial.s2.id, productIds),
        Promise.all([
          readFacets(c, trial.s1.id),
          readFacets(c, trial.s2.id),
        ]),
        readOrders(c, trial.orders),
        readDrifts(),
      ]);
      const [s1Store, s2Store] = storesArr;
      const [pData, rData] = [
        inventoryData.p as {
          inventory: InventorySnap;
          levels: Level[];
        },
        inventoryData.r as {
          inventory: InventorySnap;
          levels: Level[];
        },
      ];
      if (!(((s1Store && s2Store ) && pData ) && rData)) {
        throw new Error("missing s0 fixture data");
      }
      return {
        scenario: 0,
        roles: {
          locationIds: [trial.mainId, trial.aId, trial.bId],
          mainId: trial.mainId,
          aId: trial.aId,
          bId: trial.bId,
          poolAId: trial.poolAId,
          poolBId: trial.poolBId,
          s1Id: trial.s1.id,
          s2Id: trial.s2.id,
          categoryId: trial.categoryId,
          inventories: inventoryIds,
          products: productIds,
          variants: {
            p: trial.p.variantId,
            r: trial.r.variantId,
          },
        },
        pools,
        stores: { s1: s1Store, s2: s2Store },
        levels: { p: pData.levels, r: rData.levels },
        inventories: { p: pData.inventory, r: rData.inventory },
        admin: {
          s1: adminArr[0] ?? [],
          s2: adminArr[1] ?? [],
        },
        publicList: {
          s1: publicArr[0] ?? [],
          s2: publicArr[1] ?? [],
        },
        publicSingle: {
          s1: singleS1 as S0Snap["publicSingle"]["s1"],
          s2: singleS2 as S0Snap["publicSingle"]["s2"],
        },
        facets: {
          s1: facetsArr[0] as FacetSnap,
          s2: facetsArr[1] as FacetSnap,
        },
        orders,
        drifts,
      };
    }

    if (trial.scenario === 1) {
      const productIds = {
        component: trial.component.productId,
        pack: trial.pack.productId,
      };
      const inventoryIds = {
        component: trial.component.inventoryId,
        box: trial.boxId,
      };
      const listIds = [trial.component.productId, trial.pack.productId];
      const [
        storesArr,
        pools,
        inventoryData,
        adminArr,
        publicArr,
        singleS1,
        singleS2,
        facetsArr,
        orders,
        drifts,
      ] = await Promise.all([
        Promise.all([
          readStoreSnap(c, trial.s1.id),
          readStoreSnap(c, trial.s2.id),
        ]),
        readPoolSnaps(c, [trial.poolAId, trial.poolBId]),
        readInventoryData(c, inventoryIds, allowed),
        Promise.all([
          readAdminRows(c, trial.s1.id, listIds),
          readAdminRows(c, trial.s2.id, listIds),
        ]),
        Promise.all([
          readPublicRows(c, trial.s1.id, listIds),
          readPublicRows(c, trial.s2.id, listIds),
        ]),
        readPublicSingles(c, trial.s1.id, productIds),
        readPublicSingles(c, trial.s2.id, productIds),
        Promise.all([
          readFacets(c, trial.s1.id),
          readFacets(c, trial.s2.id),
        ]),
        readOrders(c, trial.orders),
        readDrifts(),
      ]);
      const [s1Store, s2Store] = storesArr;
      const componentData = inventoryData.component as {
        inventory: InventorySnap;
        levels: Level[];
      };
      const boxData = inventoryData.box as {
        inventory: InventorySnap;
        levels: Level[];
      };
      if (!(((s1Store && s2Store ) && componentData ) && boxData)) {
        throw new Error("missing s1 fixture data");
      }
      return {
        scenario: 1,
        roles: {
          locationIds: [trial.mainId, trial.aId, trial.bId],
          mainId: trial.mainId,
          aId: trial.aId,
          bId: trial.bId,
          poolAId: trial.poolAId,
          poolBId: trial.poolBId,
          s1Id: trial.s1.id,
          s2Id: trial.s2.id,
          categoryId: trial.categoryId,
          inventories: inventoryIds,
          products: productIds,
          variants: {
            component: trial.component.variantId,
            pack: trial.pack.variantId,
          },
          options: {
            component: trial.pack.componentOptionId,
            box: trial.pack.boxOptionId,
          },
        },
        pools,
        stores: { s1: s1Store, s2: s2Store },
        levels: { component: componentData.levels, box: boxData.levels },
        inventories: {
          component: componentData.inventory,
          box: boxData.inventory,
        },
        admin: {
          s1: adminArr[0] ?? [],
          s2: adminArr[1] ?? [],
        },
        publicList: {
          s1: publicArr[0] ?? [],
          s2: publicArr[1] ?? [],
        },
        publicSingle: {
          s1: singleS1 as S1Snap["publicSingle"]["s1"],
          s2: singleS2 as S1Snap["publicSingle"]["s2"],
        },
        facets: {
          s1: facetsArr[0] as FacetSnap,
          s2: facetsArr[1] as FacetSnap,
        },
        orders,
        drifts,
      };
    }

    const productIds = {
      p: trial.p.productId,
      q: trial.q.productId,
      e1: trial.e1.productId,
      pack: trial.pack.productId,
    };
    const inventoryIds = {
      p: trial.p.inventoryId,
      q: trial.q.inventoryId,
      e1: trial.e1.inventoryId,
    };
    const listIds = [
      trial.p.productId,
      trial.q.productId,
      trial.e1.productId,
      trial.pack.productId,
    ];
    const facetsArr = await Promise.all([
      readFacets(c, trial.s1.id),
      readFacets(c, trial.s2.id),
    ]);
    const [
      storesArr,
      pools,
      inventoryData,
      adminArr,
      publicArr,
      singleS1,
      singleS2,
      pagination,
      orders,
      drifts,
    ] = await Promise.all([
      Promise.all([
        readStoreSnap(c, trial.s1.id),
        readStoreSnap(c, trial.s2.id),
      ]),
      readPoolSnaps(c, [trial.poolAId, trial.poolBId]),
      readInventoryData(c, inventoryIds, allowed),
      Promise.all([
        readAdminRows(c, trial.s1.id, listIds),
        readAdminRows(c, trial.s2.id, listIds),
      ]),
      Promise.all([
        readPublicRows(c, trial.s1.id, listIds),
        readPublicRows(c, trial.s2.id, listIds),
      ]),
      readPublicSingles(c, trial.s1.id, {
        e1: trial.e1.productId,
        pack: trial.pack.productId,
      }),
      readPublicSingles(c, trial.s2.id, {
        e1: trial.e1.productId,
        pack: trial.pack.productId,
      }),
      readPagination(c, trial.s2.id, listIds),
      readOrders(c, trial.orders),
      readDrifts(),
    ]);
    const [s1Store, s2Store] = storesArr;
    const pData = inventoryData.p as {
      inventory: InventorySnap;
      levels: Level[];
    };
    const qData = inventoryData.q as {
      inventory: InventorySnap;
      levels: Level[];
    };
    const e1Data = inventoryData.e1 as {
      inventory: InventorySnap;
      levels: Level[];
    };
    if (!s1Store) {
      throw new Error("missing s2 store one");
    }
    if (!s2Store) {
      throw new Error("missing s2 store two");
    }
    if (!pData) {
      throw new Error("missing s2 product p");
    }
    if (!qData) {
      throw new Error("missing s2 product q");
    }
    if (!e1Data) {
      throw new Error("missing s2 product e1");
    }
    return {
      scenario: 2,
      roles: {
        locationIds: [trial.mainId, trial.aId, trial.bId],
        mainId: trial.mainId,
        aId: trial.aId,
        bId: trial.bId,
        poolAId: trial.poolAId,
        poolBId: trial.poolBId,
        s1Id: trial.s1.id,
        s2Id: trial.s2.id,
        categoryId: trial.categoryId,
        inventories: inventoryIds,
        products: productIds,
        variants: {
          p: trial.p.variantId,
          q: trial.q.variantId,
          e1: trial.e1.variantId,
          pack: trial.pack.variantId,
        },
        options: {
          p: trial.pack.pOptionId,
          q: trial.pack.qOptionId,
        },
      },
      pools,
      stores: { s1: s1Store, s2: s2Store },
      levels: {
        p: pData.levels,
        q: qData.levels,
        e1: e1Data.levels,
      },
      inventories: {
        p: pData.inventory,
        q: qData.inventory,
        e1: e1Data.inventory,
      },
      admin: {
        s1: adminArr[0] ?? [],
        s2: adminArr[1] ?? [],
      },
      publicList: {
        s1: publicArr[0] ?? [],
        s2: publicArr[1] ?? [],
      },
      publicSingle: {
        s1: singleS1 as S2Snap["publicSingle"]["s1"],
        s2: singleS2 as S2Snap["publicSingle"]["s2"],
      },
      facets: {
        s1: facetsArr[0] as FacetSnap,
        s2: facetsArr[1] as FacetSnap,
      },
      pagination,
      orders,
      drifts,
    };
  },

  close: () => {},
});

const ringNext = (ring: string[], from: string) => {
  const index = ring.indexOf(from);
  return ring[(index + 1) % ring.length] ?? ring[0] ?? from;
};

const pushTransfers = (
  acts: Choice<Act>[],
  inventoryId: string,
  levels: Level[] | undefined,
  ring: string[],
  weight: number,
) => {
  for (const from of ring) {
    const level = levels?.find((candidate) => candidate.locationId === from);
    if (level && level.left > 0) {
      acts.push(
        choice<Act>(
          {
            op: "transfer",
            inventoryId,
            from,
            to: ringNext(ring, from),
            quantity: 1,
          },
          weight,
        ),
      );
    }
  }
};

const pushCancels = (acts: Choice<Act>[], orders: OrderSnap[]) => {
  for (const order of orders) {
    if (order.status === "PENDING") {
      acts.push(choice<Act>({ op: "cancel", orderId: order.id }, 2));
    }
  }
};

const pushPoolToggle = (
  acts: Choice<Act>[],
  poolId: string,
  current: string[],
  aId: string,
  bId: string,
) => {
  const patterns = [[aId], [aId, bId], [bId]];
  const key = current.join(",");
  const index = patterns.findIndex((pattern) => pattern.join(",") === key);
  const next = patterns[(index + 1 + patterns.length) % patterns.length] ?? [
    aId,
  ];
  acts.push(
    choice<Act>({ op: "patchPool", poolId, locations: next }, 2),
  );
};

const storePoolLeft = (
  s: S0Snap | S1Snap | S2Snap,
  storeKey: "s1" | "s2",
  levels: Level[] | undefined,
) => {
  const pool = s.pools[s.stores[storeKey].stockPoolId] ?? [];
  return pool.reduce((sum, locationId) => {
    const level = levels?.find((row) => row.locationId === locationId);
    return sum + (level ? level.left : 0);
  }, 0);
};

const choicesS0 = (s: S0Snap, _step: number): Choice<Act>[] => {
  const acts: Choice<Act>[] = [];
  const ring = [s.roles.mainId, s.roles.aId, s.roles.bId];
  pushTransfers(acts, s.roles.inventories.p, s.levels.p, ring, 1);
  pushTransfers(acts, s.roles.inventories.r, s.levels.r, ring, 1);
  pushPoolToggle(
    acts,
    s.roles.poolAId,
    s.pools[s.roles.poolAId] ?? [],
    s.roles.aId,
    s.roles.bId,
  );
  const s1Next =
    s.stores.s1.stockPoolId === s.roles.poolAId
      ? s.roles.poolBId
      : s.roles.poolAId;
  const s2Next =
    s.stores.s2.stockPoolId === s.roles.poolAId
      ? s.roles.poolBId
      : s.roles.poolAId;
  acts.push(
    choice<Act>(
      { op: "moveStore", which: "s1", stockPoolId: s1Next },
      2,
    ),
  );
  acts.push(
    choice<Act>(
      { op: "moveStore", which: "s2", stockPoolId: s2Next },
      1,
    ),
  );
  const rRow = s.admin.s1.find((row) => row.id === s.roles.products.r);
  acts.push(
    choice<Act>(
      {
        op: "setCarried",
        productId: s.roles.products.r,
        carry: rRow?.carried === false,
      },
      1,
    ),
  );
  for (const which of ["s1", "s2"] as const) {
    for (const key of ["p", "r"] as const) {
      const row = s.admin[which].find(
        (candidate) => candidate.id === s.roles.products[key],
      );
      const levels = s.levels[key];
      const left = storePoolLeft(s, which, levels);
      if (row?.carried === true && left > 0) {
        for (const buyer of [0, 1] as const) {
          acts.push(
            choice<Act>(
              {
                op: "buy",
                which,
                variantId: s.roles.variants[key],
                buyer,
              },
              2,
            ),
          );
        }
      }
    }
  }
  pushCancels(acts, s.orders);
  return acts;
};

const choicesS1 = (s: S1Snap, _step: number): Choice<Act>[] => {
  const acts: Choice<Act>[] = [];
  const ring = [s.roles.mainId, s.roles.aId, s.roles.bId];
  pushTransfers(acts, s.roles.inventories.component, s.levels.component, ring, 1);
  pushTransfers(acts, s.roles.inventories.box, s.levels.box, ring, 1);
  for (const key of ["component", "box"] as const) {
    const low = s.inventories[key].lowStockAt;
    acts.push(
      choice<Act>(
        {
          op: "setLow",
          inventoryId: s.roles.inventories[key],
          value: low === 2 ? 4 : 2,
        },
        1,
      ),
    );
  }
  pushPoolToggle(
    acts,
    s.roles.poolAId,
    s.pools[s.roles.poolAId] ?? [],
    s.roles.aId,
    s.roles.bId,
  );
  const s1Next =
    s.stores.s1.stockPoolId === s.roles.poolAId
      ? s.roles.poolBId
      : s.roles.poolAId;
  const s2Next =
    s.stores.s2.stockPoolId === s.roles.poolAId
      ? s.roles.poolBId
      : s.roles.poolAId;
  acts.push(
    choice<Act>(
      { op: "moveStore", which: "s1", stockPoolId: s1Next },
      2,
    ),
  );
  acts.push(
    choice<Act>(
      { op: "moveStore", which: "s2", stockPoolId: s2Next },
      1,
    ),
  );
  for (const which of ["s1", "s2"] as const) {
    const componentLeft = storePoolLeft(s, which, s.levels.component);
    const boxLeft = storePoolLeft(s, which, s.levels.box);
    if (componentLeft > 0) {
      for (const buyer of [0, 1] as const) {
        acts.push(
          choice<Act>(
            {
              op: "buy",
              which,
              variantId: s.roles.variants.component,
              buyer,
            },
            2,
          ),
        );
      }
    }
    if (componentLeft > 0 && boxLeft > 0) {
      for (const buyer of [0, 1] as const) {
        acts.push(
          choice<Act>(
            {
              op: "buy",
              which,
              variantId: s.roles.variants.pack,
              buyer,
            },
            2,
          ),
        );
      }
    }
  }
  pushCancels(acts, s.orders);
  return acts;
};

const choicesS2 = (s: S2Snap, step: number): Choice<Act>[] => {
  const acts: Choice<Act>[] = [];
  const ring = [s.roles.mainId, s.roles.aId, s.roles.bId];
  for (const key of ["p", "q", "e1"] as const) {
    const levels = s.levels[key];
    const sources = ring.filter((locationId) => {
      const level = levels.find((row) => row.locationId === locationId);
      return level !== undefined && level.left > 0;
    });
    const from = sources[step % Math.max(sources.length, 1)];
    if (from) {
      acts.push(
        choice<Act>(
          {
            op: "transfer",
            inventoryId: s.roles.inventories[key],
            from,
            to: ringNext(ring, from),
            quantity: 1,
          },
          2,
        ),
      );
    }
  }
  for (const key of ["p", "q"] as const) {
    const low = s.inventories[key].lowStockAt;
    acts.push(
      choice<Act>(
        {
          op: "setLow",
          inventoryId: s.roles.inventories[key],
          value: low === 2 ? 4 : 2,
        },
        1,
      ),
    );
  }
  pushPoolToggle(
    acts,
    s.roles.poolAId,
    s.pools[s.roles.poolAId] ?? [],
    s.roles.aId,
    s.roles.bId,
  );
  const s1Next =
    s.stores.s1.stockPoolId === s.roles.poolAId
      ? s.roles.poolBId
      : s.roles.poolAId;
  const s2Next =
    s.stores.s2.stockPoolId === s.roles.poolAId
      ? s.roles.poolBId
      : s.roles.poolAId;
  acts.push(
    choice<Act>(
      { op: "moveStore", which: "s1", stockPoolId: s1Next },
      2,
    ),
  );
  acts.push(
    choice<Act>(
      { op: "moveStore", which: "s2", stockPoolId: s2Next },
      1,
    ),
  );
  const e1Row = s.admin.s2.find((row) => row.id === s.roles.products.e1);
  acts.push(
    choice<Act>(
      {
        op: "setCarried",
        productId: s.roles.products.e1,
        carry: e1Row?.carried === false,
      },
      1,
    ),
  );
  for (const which of ["s1", "s2"] as const) {
    const available = (["p", "q", "e1"] as const).filter((key) => {
      const row = s.admin[which].find(
        (candidate) => candidate.id === s.roles.products[key],
      );
      return (
        row?.carried === true && storePoolLeft(s, which, s.levels[key]) > 0
      );
    });
    const picked = available[step % Math.max(available.length, 1)];
    if (picked) {
      for (const buyer of [0, 1] as const) {
        acts.push(
          choice<Act>(
            {
              op: "buy",
              which,
              variantId: s.roles.variants[picked],
              buyer,
            },
            3,
          ),
        );
      }
    }
  }
  pushCancels(acts, s.orders);
  return acts;
};

const checkReply = (action: Act, reply: Reply) => {
  if (action.op === "transfer") {
    if (reply.status === 200) {
      return;
    }
    assert(
      (reply.status === 409 && reply.code === "INSUFFICIENT_STOCK") ||
        (reply.status === 422 && reply.code === "LOCATION_NOT_FOUND"),
      "transfer-off-ok",
      `transfer ${reply.status} ${reply.code ?? ""}`,
    );
    return;
  }
  if (action.op === "patchPool") {
    assert(
      reply.status === 200,
      "patch-pool-ok",
      `pool patch ${reply.status} ${reply.code ?? ""}`,
    );
    return;
  }
  if (action.op === "moveStore") {
    assert(
      reply.status === 200,
      "move-store-ok",
      `store move ${reply.status} ${reply.code ?? ""}`,
    );
    return;
  }
  if (action.op === "setCarried") {
    assert(
      reply.status === 200,
      "set-carried-ok",
      `set carried ${reply.status} ${reply.code ?? ""}`,
    );
    return;
  }
  if (action.op === "setLow") {
    assert(
      reply.status === 200,
      "set-low-ok",
      `set low ${reply.status} ${reply.code ?? ""}`,
    );
    return;
  }
  if (action.op === "buy") {
    assert(
      reply.status === 201 ||
        (reply.status === 409 &&
          (reply.code === "INSUFFICIENT_STOCK" ||
            reply.code === "VARIANT_NOT_AVAILABLE")),
      "buy-off-ok",
      `checkout ${reply.status} ${reply.code ?? ""}`,
    );
    return;
  }
  if (reply.status === 200) {
    return;
  }
  assert(
    reply.status === 409 &&
      (reply.code === "INVALID_STATUS_TRANSITION" ||
        reply.code === "ORDER_REQUIRES_REFUND" ||
        reply.code === "ORDER_STATUS_CHANGED"),
    "cancel-off-ok",
    `cancel ${reply.status} ${reply.code ?? ""}`,
  );
};

const checkDrifts = (drifts: DriftSnap, prefix: string) => {
  assert(
    drifts.allocation.length === 0,
    `${prefix}-allocation-drift`,
    drifts.allocation.join(","),
  );
  assert(
    drifts.bundleStock.length === 0,
    `${prefix}-bundle-stock-drift`,
    drifts.bundleStock.join(","),
  );
  assert(
    drifts.level.length === 0,
    `${prefix}-level-drift`,
    drifts.level.join(","),
  );
  assert(
    drifts.listing.length === 0,
    `${prefix}-listing-drift`,
    drifts.listing.join(","),
  );
  assert(
    drifts.orderNumber.length === 0,
    `${prefix}-order-number-drift`,
    drifts.orderNumber.join(","),
  );
  assert(
    drifts.priceListListing.length === 0,
    `${prefix}-price-list-listing-drift`,
    JSON.stringify(drifts.priceListListing),
  );
  assert(
    drifts.reserved.length === 0,
    `${prefix}-reserved-drift`,
    drifts.reserved.join(","),
  );
  assert(
    drifts.storeStock.length === 0,
    `${prefix}-store-stock-drift`,
    JSON.stringify(drifts.storeStock),
  );
  assert(
    drifts.unusedPriceList.length === 0,
    `${prefix}-unused-price-list-drift`,
    drifts.unusedPriceList.map(({ id }) => id).join(","),
  );
  assert(
    drifts.usage.length === 0,
    `${prefix}-usage-drift`,
    drifts.usage.join(","),
  );
};

const leftInPool = (levels: Level[] | undefined, pool: string[]) =>
  pool.reduce((sum, locationId) => {
    const level = levels?.find((row) => row.locationId === locationId);
    return sum + (level ? level.left : 0);
  }, 0);

const singleState = (left: number, lowStockAt: number) => {
  if (left < 1) {
    return "out";
  }
  return left <= lowStockAt ? "low" : "in";
};

const packState = (components: { left: number; lowStockAt: number }[]) => {
  if (components.some(({ left }) => left < 1)) {
    return "out";
  }
  return components.some(({ left, lowStockAt }) => left <= lowStockAt)
    ? "low"
    : "in";
};

const choiceState = (options: { left: number; lowStockAt: number }[]) => {
  if (!options.some(({ left }) => left >= 1)) {
    return "out";
  }
  return options.some(({ left, lowStockAt }) => left > lowStockAt)
    ? "in"
    : "low";
};

const checkInventoryTotals = (
  prefix: string,
  key: string,
  inventory: InventorySnap,
  levels: Level[] | undefined,
  initialOnHand: number,
) => {
  const rows = levels ?? [];
  assert(
    inventory.available >= 0,
    `${prefix}-${key}-available-non-negative`,
    `available ${inventory.available}`,
  );
  assert(
    inventory.reserved >= 0,
    `${prefix}-${key}-reserved-non-negative`,
    `reserved ${inventory.reserved}`,
  );
  assert(
    rows.every(
      (row) =>
        row.onHand >= 0 &&
        row.reserved >= 0 &&
        row.left >= 0 &&
        row.left === row.onHand - row.reserved &&
        row.onHand >= row.reserved,
    ),
    `${prefix}-${key}-levels-valid`,
    JSON.stringify(rows),
  );
  const onHand = rows.reduce((sum, row) => sum + row.onHand, 0);
  const reserved = rows.reduce((sum, row) => sum + row.reserved, 0);
  assert(
    onHand === inventory.available + inventory.reserved,
    `${prefix}-${key}-levels-match-on-hand`,
    `levels ${onHand}, inventory ${inventory.available}+${inventory.reserved}`,
  );
  assert(
    reserved === inventory.reserved,
    `${prefix}-${key}-levels-match-reserved`,
    `levels ${reserved}, inventory ${inventory.reserved}`,
  );
  assert(
    onHand === initialOnHand,
    `${prefix}-${key}-on-hand-constant`,
    `on hand ${onHand}, expected ${initialOnHand}`,
  );
};

const pendingByVariant = (orders: OrderSnap[]) => {
  const counts = new Map<string, number>();
  for (const order of orders) {
    if (order.status === "PENDING") {
      for (const item of order.items) {
        if (item.variantId) {
          counts.set(
            item.variantId,
            (counts.get(item.variantId) ?? 0) + item.quantity,
          );
        }
      }
    }
  }
  return counts;
};

const checkOrders = (prefix: string, orders: OrderSnap[]) => {
  assert(
    orders.every(
      (order) => order.status === "PENDING" || order.status === "CANCELLED",
    ),
    `${prefix}-order-status-known`,
    JSON.stringify(orders.map(({ status }) => status)),
  );
};

const checkAdminCommon = (
  prefix: string,
  storeKey: "s1" | "s2",
  rows: AdminRow[],
  expectedCount: number,
) => {
  assert(
    rows.length === expectedCount,
    `${prefix}-admin-count-${storeKey}`,
    `rows ${rows.length}, expected ${expectedCount}`,
  );
};

const assertRowValue = (
  prefix: string,
  role: string,
  storeKey: "s1" | "s2",
  field: string,
  actual: unknown,
  expected: unknown,
) => {
  assert(
    actual === expected,
    `${prefix}-admin-${storeKey}-${role}-${field}`,
    `actual ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`,
  );
};

const checkPublicList = (
  prefix: string,
  storeKey: "s1" | "s2",
  rows: PublicRow[],
  expected: Map<string, { state: string; priceMin: number; priceMax: number }>,
) => {
  const actualIds = rows.map(({ id }) => id).toSorted();
  const expectedIds = [...expected.keys()].toSorted();
  assert(
    JSON.stringify(actualIds) === JSON.stringify(expectedIds),
    `${prefix}-public-list-ids-${storeKey}`,
    `actual ${actualIds.join(",")}, expected ${expectedIds.join(",")}`,
  );
  for (const [id, want] of expected) {
    const row = rows.find((candidate) => candidate.id === id);
    assert(
      row !== undefined,
      `${prefix}-public-list-row-${storeKey}`,
      `missing ${id}`,
    );
    assert(
      row.stockState === want.state,
      `${prefix}-public-list-state-${storeKey}`,
      `${id}: ${row.stockState}, expected ${want.state}`,
    );
    assert(
      row.priceMin === want.priceMin && row.priceMax === want.priceMax,
      `${prefix}-public-list-price-${storeKey}`,
      `${id}: ${row.priceMin}-${row.priceMax}, expected ${want.priceMin}-${want.priceMax}`,
    );
  }
};

const checkPublicSingle = (
  prefix: string,
  storeKey: "s1" | "s2",
  role: string,
  single: PublicSingle,
  expected: {
    state: string | null;
    variantId: string;
    variantState: string | null;
    options?: Record<string, string | null>;
  },
) => {
  if (expected.state === null) {
    assert(
      single.status === 404,
      `${prefix}-single-status-${storeKey}-${role}`,
      `status ${single.status}, expected 404`,
    );
    assert(
      single.stockState === null,
      `${prefix}-single-state-${storeKey}-${role}`,
      `state ${single.stockState}, expected none`,
    );
    return;
  }
  assert(
    single.status === 200,
    `${prefix}-single-status-${storeKey}-${role}`,
    `status ${single.status}, expected 200`,
  );
  assert(
    single.stockState === expected.state,
    `${prefix}-single-state-${storeKey}-${role}`,
    `state ${single.stockState}, expected ${expected.state}`,
  );
  if (expected.variantState !== null) {
    const variantState = Object.fromEntries(single.variantStates)[
      expected.variantId
    ];
    assert(
      variantState === expected.variantState,
      `${prefix}-single-variant-state-${storeKey}-${role}`,
      `variant ${variantState}, expected ${expected.variantState}`,
    );
  }
  for (const [optionId, optionState] of Object.entries(
    expected.options ?? {},
  )) {
    const actual = Object.fromEntries(single.optionStates)[optionId];
    assert(
      actual === optionState,
      `${prefix}-single-option-state-${storeKey}-${role}`,
      `option ${optionId}: ${actual}, expected ${optionState}`,
    );
  }
};

const checkFacets = (
  prefix: string,
  storeKey: "s1" | "s2",
  facets: FacetSnap,
  expected: {
    total: number;
    published: number;
    single: number;
    bundle: number;
    categoryId: string;
    categoryCount: number;
    lows: number;
    outs: number;
    untracked: number;
  },
) => {
  if (facets.preparing) {
    return;
  }
  assert(
    facets.status.all === expected.total &&
      facets.status.published === expected.published &&
      facets.status.draft === 0 &&
      facets.status.archived === 0,
    `${prefix}-facets-status-${storeKey}`,
    JSON.stringify(facets.status),
  );
  assert(
    facets.kind.all === expected.total &&
      facets.kind.single === expected.single &&
      facets.kind.bundle === expected.bundle,
    `${prefix}-facets-kind-${storeKey}`,
    JSON.stringify(facets.kind),
  );
  assert(
    facets.stock.low === expected.lows &&
      facets.stock.out === expected.outs &&
      facets.stock.untracked === expected.untracked,
    `${prefix}-facets-stock-${storeKey}`,
    JSON.stringify(facets.stock),
  );
  assert(
    facets.stats.all === expected.total &&
      facets.stats.published === expected.published &&
      facets.stats.draft === 0 &&
      facets.stats.low === expected.lows &&
      facets.stats.out === expected.outs,
    `${prefix}-facets-stats-${storeKey}`,
    JSON.stringify(facets.stats),
  );
  const category =
    facets.category.find(([id]) => id === expected.categoryId)?.[1] ?? 0;
  assert(
    category === expected.categoryCount,
    `${prefix}-facets-category-${storeKey}`,
    `category ${category}, expected ${expected.categoryCount}`,
  );
};

const checkS0 = (s: S0Snap) => {
  checkDrifts(s.drifts, "s0");
  checkOrders("s0", s.orders);
  for (const storeKey of ["s1", "s2"] as const) {
    const pool = s.pools[s.stores[storeKey].stockPoolId];
    assert(
      pool !== undefined && pool.length > 0,
      `s0-pool-${storeKey}`,
      `store pool ${s.stores[storeKey].stockPoolId}`,
    );
    assert(
      s.stores[storeKey].assortment === "ALL",
      `s0-assortment-${storeKey}`,
      s.stores[storeKey].assortment,
    );
  }
  assert(
    s.stores.s1.exceptions === 0 || s.stores.s1.exceptions === 1,
    "s0-s1-exceptions",
    `${s.stores.s1.exceptions}`,
  );
  assert(
    s.stores.s2.exceptions === 0,
    "s0-s2-exceptions",
    `${s.stores.s2.exceptions}`,
  );
  const carriedR = s.stores.s1.exceptions === 0;
  const lowAt = { p: 2, r: 2 };
  const initialOnHand = { p: 7, r: 3 };
  for (const key of ["p", "r"] as const) {
    checkInventoryTotals(
      "s0",
      key,
      s.inventories[key],
      s.levels[key],
      initialOnHand[key],
    );
  }
  const pending = pendingByVariant(s.orders);
  assert(
    s.inventories.p.reserved === (pending.get(s.roles.variants.p) ?? 0),
    "s0-p-reserved-orders",
    `reserved ${s.inventories.p.reserved}, orders ${pending.get(s.roles.variants.p) ?? 0}`,
  );
  assert(
    s.inventories.r.reserved === (pending.get(s.roles.variants.r) ?? 0),
    "s0-r-reserved-orders",
    `reserved ${s.inventories.r.reserved}, orders ${pending.get(s.roles.variants.r) ?? 0}`,
  );

  const productRoles = ["p", "r"] as const;
  const prices = { p: 1000, r: 1100 } as const;
  for (const storeKey of ["s1", "s2"] as const) {
    const pool = s.pools[s.stores[storeKey].stockPoolId] ?? [];
    const leftP = leftInPool(s.levels.p, pool);
    const leftR = leftInPool(s.levels.r, pool);
    const carried: Record<"p" | "r", boolean> = {
      p: true,
      r: storeKey === "s1" ? carriedR : true,
    };
    const states: Record<"p" | "r", string | null> = {
      p: singleState(leftP, lowAt.p),
      r: carried.r ? singleState(leftR, lowAt.r) : null,
    };
    const totals: Record<"p" | "r", number | null> = {
      p: leftP,
      r: leftR,
    };
    checkAdminCommon("s0", storeKey, s.admin[storeKey], 2);
    for (const role of productRoles) {
      const id = s.roles.products[role];
      const row = s.admin[storeKey].find((candidate) => candidate.id === id);
      assert(
        row !== undefined,
        `s0-admin-row-${storeKey}-${role}`,
        `missing ${id}`,
      );
      assertRowValue(
        "s0",
        role,
        storeKey,
        "carried",
        row.carried,
        carried[role],
      );
      assertRowValue(
        "s0",
        role,
        storeKey,
        "state",
        row.stockState,
        states[role],
      );
      assertRowValue(
        "s0",
        role,
        storeKey,
        "totalStock",
        row.totalStock,
        totals[role],
      );
      assertRowValue(
        "s0",
        role,
        storeKey,
        "lowestAvailable",
        row.lowestAvailable,
        totals[role],
      );
      assertRowValue(
        "s0",
        role,
        storeKey,
        "priceMin",
        row.priceMin,
        prices[role],
      );
      assertRowValue(
        "s0",
        role,
        storeKey,
        "priceMax",
        row.priceMax,
        prices[role],
      );
    }
    const publicExpected = new Map<
      string,
      { state: string; priceMin: number; priceMax: number }
    >();
    for (const role of productRoles) {
      if (carried[role]) {
        const state = states[role];
        assert(
          state !== null,
          `s0-carried-state-${storeKey}-${role}`,
          "carried product has no state",
        );
        publicExpected.set(s.roles.products[role], {
          state,
          priceMin: prices[role],
          priceMax: prices[role],
        });
      }
    }
    checkPublicList("s0", storeKey, s.publicList[storeKey], publicExpected);
    for (const role of productRoles) {
      checkPublicSingle(
        "s0",
        storeKey,
        role,
        s.publicSingle[storeKey][role],
        {
          state: carried[role] ? states[role] : null,
          variantId: s.roles.variants[role],
          variantState: carried[role] ? states[role] : null,
        },
      );
    }
    const rows = s.admin[storeKey];
    checkFacets("s0", storeKey, s.facets[storeKey], {
      total: 2,
      published: 2,
      single: 2,
      bundle: 0,
      categoryId: s.roles.categoryId,
      categoryCount: 2,
      lows: rows.filter(({ stockState }) => stockState === "low").length,
      outs: rows.filter(({ stockState }) => stockState === "out").length,
      untracked: rows.filter(({ stockCount }) => stockCount === 0).length,
    });
  }
};

const checkS1 = (s: S1Snap) => {
  checkDrifts(s.drifts, "s1");
  checkOrders("s1", s.orders);
  for (const storeKey of ["s1", "s2"] as const) {
    const pool = s.pools[s.stores[storeKey].stockPoolId];
    assert(
      pool !== undefined && pool.length > 0,
      `s1-pool-${storeKey}`,
      `store pool ${s.stores[storeKey].stockPoolId}`,
    );
    assert(
      s.stores[storeKey].assortment === "ALL",
      `s1-assortment-${storeKey}`,
      s.stores[storeKey].assortment,
    );
    assert(
      s.stores[storeKey].exceptions === 0,
      `s1-exceptions-${storeKey}`,
      `${s.stores[storeKey].exceptions}`,
    );
  }
  checkInventoryTotals(
    "s1",
    "component",
    s.inventories.component,
    s.levels.component,
    7,
  );
  checkInventoryTotals("s1", "box", s.inventories.box, s.levels.box, 6);
  const pending = pendingByVariant(s.orders);
  const pendingPack = pending.get(s.roles.variants.pack) ?? 0;
  const pendingComponent = pending.get(s.roles.variants.component) ?? 0;
  assert(
    s.inventories.component.reserved === pendingPack + pendingComponent,
    "s1-component-reserved-orders",
    `reserved ${s.inventories.component.reserved}, orders ${pendingPack + pendingComponent}`,
  );
  assert(
    s.inventories.box.reserved === pendingPack,
    "s1-box-reserved-orders",
    `reserved ${s.inventories.box.reserved}, orders ${pendingPack}`,
  );
  const componentPrices = { component: 800, pack: 2000 } as const;
  for (const storeKey of ["s1", "s2"] as const) {
    const pool = s.pools[s.stores[storeKey].stockPoolId] ?? [];
    const leftComponent = leftInPool(s.levels.component, pool);
    const leftBox = leftInPool(s.levels.box, pool);
    const componentState = singleState(
      leftComponent,
      s.inventories.component.lowStockAt,
    );
    const boxState = singleState(leftBox, s.inventories.box.lowStockAt);
    const pack = packState([
      { left: leftComponent, lowStockAt: s.inventories.component.lowStockAt },
      { left: leftBox, lowStockAt: s.inventories.box.lowStockAt },
    ]);
    checkAdminCommon("s1", storeKey, s.admin[storeKey], 2);
    const componentRow = s.admin[storeKey].find(
      (row) => row.id === s.roles.products.component,
    );
    const packRow = s.admin[storeKey].find(
      (row) => row.id === s.roles.products.pack,
    );
    assert(
      componentRow !== undefined,
      `s1-admin-row-${storeKey}-component`,
      "missing component",
    );
    assert(
      packRow !== undefined,
      `s1-admin-row-${storeKey}-pack`,
      "missing pack",
    );
    assertRowValue(
      "s1",
      "component",
      storeKey,
      "carried",
      componentRow.carried,
      true,
    );
    assertRowValue(
      "s1",
      "component",
      storeKey,
      "state",
      componentRow.stockState,
      componentState,
    );
    assertRowValue(
      "s1",
      "component",
      storeKey,
      "totalStock",
      componentRow.totalStock,
      leftComponent,
    );
    assertRowValue(
      "s1",
      "component",
      storeKey,
      "lowestAvailable",
      componentRow.lowestAvailable,
      leftComponent,
    );
    assertRowValue(
      "s1",
      "component",
      storeKey,
      "lowestLowStockAt",
      componentRow.lowestLowStockAt,
      s.inventories.component.lowStockAt,
    );
    assertRowValue(
      "s1",
      "component",
      storeKey,
      "priceMin",
      componentRow.priceMin,
      componentPrices.component,
    );
    assertRowValue(
      "s1",
      "component",
      storeKey,
      "priceMax",
      componentRow.priceMax,
      componentPrices.component,
    );
    assertRowValue(
      "s1",
      "pack",
      storeKey,
      "carried",
      packRow.carried,
      true,
    );
    assertRowValue("s1", "pack", storeKey, "state", packRow.stockState, pack);
    assertRowValue(
      "s1",
      "pack",
      storeKey,
      "totalStock",
      packRow.totalStock,
      null,
    );
    assertRowValue(
      "s1",
      "pack",
      storeKey,
      "lowestAvailable",
      packRow.lowestAvailable,
      null,
    );
    assertRowValue(
      "s1",
      "pack",
      storeKey,
      "priceMin",
      packRow.priceMin,
      componentPrices.pack,
    );
    assertRowValue(
      "s1",
      "pack",
      storeKey,
      "priceMax",
      packRow.priceMax,
      componentPrices.pack,
    );
    checkPublicList(
      "s1",
      storeKey,
      s.publicList[storeKey],
      new Map([
        [
          s.roles.products.component,
          {
            state: componentState,
            priceMin: componentPrices.component,
            priceMax: componentPrices.component,
          },
        ],
        [
          s.roles.products.pack,
          {
            state: pack,
            priceMin: componentPrices.pack,
            priceMax: componentPrices.pack,
          },
        ],
      ]),
    );
    checkPublicSingle(
      "s1",
      storeKey,
      "component",
      s.publicSingle[storeKey].component,
      {
        state: componentState,
        variantId: s.roles.variants.component,
        variantState: componentState,
      },
    );
    checkPublicSingle(
      "s1",
      storeKey,
      "pack",
      s.publicSingle[storeKey].pack,
      {
        state: pack,
        variantId: s.roles.variants.pack,
        variantState: pack,
        options: {
          [s.roles.options.component]: componentState,
          [s.roles.options.box]: boxState,
        },
      },
    );
    const rows = s.admin[storeKey];
    checkFacets("s1", storeKey, s.facets[storeKey], {
      total: 2,
      published: 2,
      single: 1,
      bundle: 1,
      categoryId: s.roles.categoryId,
      categoryCount: 1,
      lows: rows.filter(({ stockState }) => stockState === "low").length,
      outs: rows.filter(({ stockState }) => stockState === "out").length,
      untracked: rows.filter(({ stockCount }) => stockCount === 0).length,
    });
  }
};

const checkS2 = (s: S2Snap) => {
  checkDrifts(s.drifts, "s2");
  checkOrders("s2", s.orders);
  const s1Pool = s.pools[s.stores.s1.stockPoolId];
  const s2Pool = s.pools[s.stores.s2.stockPoolId];
  assert(
    s1Pool !== undefined && s1Pool.length > 0,
    "s2-pool-s1",
    `store pool ${s.stores.s1.stockPoolId}`,
  );
  assert(
    s2Pool !== undefined && s2Pool.length > 0,
    "s2-pool-s2",
    `store pool ${s.stores.s2.stockPoolId}`,
  );
  assert(
    s.stores.s1.assortment === "ALL" && s.stores.s1.exceptions === 0,
    "s2-s1-assortment",
    `${s.stores.s1.assortment} ${s.stores.s1.exceptions}`,
  );
  assert(
    s.stores.s2.assortment === "SELECTED" &&
      (s.stores.s2.exceptions === 3 || s.stores.s2.exceptions === 4),
    "s2-s2-assortment",
    `${s.stores.s2.assortment} ${s.stores.s2.exceptions}`,
  );
  const carriedE1 = s.stores.s2.exceptions === 4;
  const initialOnHand = { p: 6, q: 5, e1: 4 } as const;
  for (const key of ["p", "q", "e1"] as const) {
    checkInventoryTotals(
      "s2",
      key,
      s.inventories[key],
      s.levels[key],
      initialOnHand[key],
    );
  }
  const pending = pendingByVariant(s.orders);
  for (const key of ["p", "q", "e1"] as const) {
    const expected = pending.get(s.roles.variants[key]) ?? 0;
    assert(
      s.inventories[key].reserved === expected,
      `s2-${key}-reserved-orders`,
      `reserved ${s.inventories[key].reserved}, orders ${expected}`,
    );
  }

  const productRoles = ["p", "q", "e1", "pack"] as const;
  const prices = { p: 1000, q: 1100, e1: 900, pack: 2500 } as const;
  for (const storeKey of ["s1", "s2"] as const) {
    const pool = s.pools[s.stores[storeKey].stockPoolId] ?? [];
    const leftP = leftInPool(s.levels.p, pool);
    const leftQ = leftInPool(s.levels.q, pool);
    const leftE1 = leftInPool(s.levels.e1, pool);
    const states: Record<(typeof productRoles)[number], string | null> = {
      p: singleState(leftP, s.inventories.p.lowStockAt),
      q: singleState(leftQ, s.inventories.q.lowStockAt),
      e1: singleState(leftE1, s.inventories.e1.lowStockAt),
      pack: choiceState([
        { left: leftP, lowStockAt: s.inventories.p.lowStockAt },
        { left: leftQ, lowStockAt: s.inventories.q.lowStockAt },
      ]),
    };
    const carried: Record<(typeof productRoles)[number], boolean> = {
      p: true,
      q: true,
      e1: storeKey === "s2" ? carriedE1 : true,
      pack: true,
    };
    const totals: Record<(typeof productRoles)[number], number | null> = {
      p: leftP,
      q: leftQ,
      e1: leftE1,
      pack: null,
    };
    checkAdminCommon("s2", storeKey, s.admin[storeKey], 4);
    for (const role of productRoles) {
      const id = s.roles.products[role];
      const row = s.admin[storeKey].find((candidate) => candidate.id === id);
      assert(
        row !== undefined,
        `s2-admin-row-${storeKey}-${role}`,
        `missing ${id}`,
      );
      assertRowValue(
        "s2",
        role,
        storeKey,
        "carried",
        row.carried,
        carried[role],
      );
      assertRowValue(
        "s2",
        role,
        storeKey,
        "state",
        row.stockState,
        carried[role] ? states[role] : null,
      );
      assertRowValue(
        "s2",
        role,
        storeKey,
        "totalStock",
        row.totalStock,
        totals[role],
      );
      assertRowValue(
        "s2",
        role,
        storeKey,
        "lowestAvailable",
        row.lowestAvailable,
        totals[role],
      );
      assertRowValue(
        "s2",
        role,
        storeKey,
        "priceMin",
        row.priceMin,
        prices[role],
      );
      assertRowValue(
        "s2",
        role,
        storeKey,
        "priceMax",
        row.priceMax,
        prices[role],
      );
    }
    const publicExpected = new Map<
      string,
      { state: string; priceMin: number; priceMax: number }
    >();
    for (const role of productRoles) {
      const state = states[role];
      if (carried[role]) {
        assert(
          state !== null,
          `s2-carried-state-${storeKey}-${role}`,
          "carried product has no state",
        );
        publicExpected.set(s.roles.products[role], {
          state,
          priceMin: prices[role],
          priceMax: prices[role],
        });
      }
    }
    checkPublicList("s2", storeKey, s.publicList[storeKey], publicExpected);
    for (const role of ["e1", "pack"] as const) {
      const expectedState = carried[role] ? states[role] : null;
      checkPublicSingle(
        "s2",
        storeKey,
        role,
        s.publicSingle[storeKey][role],
        {
          state: expectedState,
          variantId: s.roles.variants[role],
          variantState: expectedState,
          options:
            role === "pack"
              ? {
                  [s.roles.options.p]: states.p,
                  [s.roles.options.q]: states.q,
                }
              : undefined,
        },
      );
    }
    const rows = s.admin[storeKey];
    checkFacets("s2", storeKey, s.facets[storeKey], {
      total: 4,
      published: 4,
      single: 3,
      bundle: 1,
      categoryId: s.roles.categoryId,
      categoryCount: 3,
      lows: rows.filter(({ stockState }) => stockState === "low").length,
      outs: rows.filter(({ stockState }) => stockState === "out").length,
      untracked: rows.filter(({ stockCount }) => stockCount === 0).length,
    });
  }
  if (!s.facets.s2.preparing) {
    const adminStates = new Map(
      s.admin.s2.map((row) => [row.id, row.stockState] as const),
    );
    const allIds = s.admin.s2.map(({ id }) => id).toSorted();
    assert(
      s.pagination.ascIds.length === 4 &&
        JSON.stringify(s.pagination.ascIds.toSorted()) ===
          JSON.stringify(allIds),
      "s2-pagination-asc-count",
      s.pagination.ascIds.join(","),
    );
    assert(
      JSON.stringify(s.pagination.pageIds) ===
        JSON.stringify(s.pagination.ascIds),
      "s2-pagination-pages",
      `${s.pagination.pageIds.join(",")} vs ${s.pagination.ascIds.join(",")}`,
    );
    assert(
      s.pagination.descIds.length === 4 &&
        JSON.stringify(s.pagination.descIds.toSorted()) ===
          JSON.stringify(allIds),
      "s2-pagination-desc-count",
      s.pagination.descIds.join(","),
    );
    const ascRank: Record<string, number> = {
      out: 0,
      low: 1,
      in: 2,
    };
    const descRank: Record<string, number> = {
      in: 0,
      low: 1,
      out: 2,
    };
    const ascRanks = s.pagination.ascIds.map((id, index) => {
      const state = adminStates.get(id) ?? null;
      assert(
        s.pagination.ascStates[index] === state,
        "s2-pagination-asc-state",
        `${id}: ${s.pagination.ascStates[index]}, expected ${state}`,
      );
      return state === null ? 3 : (ascRank[state] ?? 9);
    });
    assert(
      ascRanks.every((rank, index) => index === 0 || (ascRanks[index - 1] ?? 0) <= rank),
      "s2-pagination-asc-order",
      JSON.stringify(ascRanks),
    );
    const descRanks = s.pagination.descIds.map((id, index) => {
      const state = adminStates.get(id) ?? null;
      assert(
        s.pagination.descStates[index] === state,
        "s2-pagination-desc-state",
        `${id}: ${s.pagination.descStates[index]}, expected ${state}`,
      );
      return state === null ? 3 : (descRank[state] ?? 9);
    });
    assert(
      descRanks.every((rank, index) => index === 0 || (descRanks[index - 1] ?? 0) <= rank),
      "s2-pagination-desc-order",
      JSON.stringify(descRanks),
    );
  }
};

export default test<Act, {}, { world: typeof world }>({
  id: "store-stock-shelf-races",
  maxSteps: 14,
  concurrency: 2,
  hosts: { world },
  cover: { s0: 0, s1: 0, s2: 0 },
  state: () => ({}),
  choices(w): Choice<Act>[] {
    const s = w.snapshots.world;
    const scenario = scenarioOf(w.seed);
    if (s.scenario !== scenario) {
      return [];
    }
    if (s.scenario === 0) {
      return choicesS0(s, w.step);
    }
    if (s.scenario === 1) {
      return choicesS1(s, w.step);
    }
    return choicesS2(s, w.step);
  },
  act(w, a) {
    w.hosts.world.send(a);
  },
  reply(_w, sent, raw) {
    checkReply(sent.action as Act, raw as Reply);
  },
  check(w) {
    const s = w.snapshots.world;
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
