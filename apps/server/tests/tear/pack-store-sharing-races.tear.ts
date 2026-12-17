import type { Choice } from "@anomaly/tear/mbt";

import { testDb } from "../tear/harness";
import { installStubs } from "../tear/stubs";

const { treaty } = await import("@elysia/eden");
const { locationRouter, stockPoolRouter } =
  await import("@rechop/server/modules/locations");
const { productsRouter } = await import("@rechop/server/modules/products");
const { storeRouter } = await import("@rechop/server/modules/stores");
const mbt = await import("@anomaly/tear/mbt");
const { choice, host, test } = mbt;
const assert: typeof mbt.assert = mbt.assert;
const {
  createSessionCookie,
  createTestCategory,
  file,
  LOCALE,
  mockStripe,
  mockUtapi,
  named,
  ownStock,
  randomLowerString,
  sentSlots,
  translated,
} = await import("../utils/helper");
const {
  allocationDrift,
  bundleStockDrift,
  listingDrift,
  priceListListingDrift,
  surchargeDrift,
  unusedPriceListDrift,
} = await import("../utils/drift");
const {
  bundleOptionPriceTable,
  priceListListingTable,
  priceTable,
  storeTable,
} = await import("../../drizzle/schema");
const { eq, inArray } = await import("drizzle-orm");

await mockStripe();
await mockUtapi();

const cookie = await createSessionCookie(testDb);
const adminStores = treaty(storeRouter, { headers: { cookie } });
const adminProducts = treaty(productsRouter, { headers: { cookie } });
const anyoneStores = treaty(storeRouter);
const imagePath = `${import.meta.dir}/../public/cumin.webp`;

type Action =
  | {
      s: "s1";
      op: "edit";
      label: "base" | "sister";
      amount: number;
      version: number;
    }
  | { s: "s2"; op: "detach" }
  | { s: "s2"; op: "edit"; amount: number; version: number }
  | { s: "s2"; op: "isolate"; amount: number; version: number }
  | { s: "s3"; op: "leave" }
  | { s: "s3"; op: "edit"; amount: number; version: number }
  | { s: "s4"; op: "leave"; label: "base" | "sister" }
  | { s: "s5"; op: "create" }
  | { s: "s5"; op: "edit"; amount: number; version: number }
  | { s: "s6"; op: "publish"; version: number }
  | { s: "s6"; op: "leave" };

interface Outcome {
  amount: number | null;
  code: string | null;
  kind: string;
  problems: string[];
  status: number;
}

interface ShelfItem {
  id: string;
  priceMax: number | null;
  priceMin: number | null;
  stockState: string | null;
}

interface AdminPack {
  prices: Record<string, number>;
  productStatus: string;
  quantity: number;
  surcharges: {
    pepper: Record<string, number>;
    salt: Record<string, number>;
  };
  version: number;
}

interface ShopProduct {
  currency: string | null;
  fromPrice: number | null;
  price: number | null;
  priceMax: number | null;
  priceMin: number | null;
  status: number;
  stockState: string | null;
  surcharges: { pepper: number | null; salt: number | null };
  value: number | null;
}

interface AdminListRow {
  carried: boolean | null;
  priceMax: number | null;
  priceMin: number | null;
}

interface StorePack {
  adminList: AdminListRow | null;
  product: ShopProduct;
  shelf: ShelfItem[];
}

interface StoreView {
  pack: StorePack;
  shares: string[];
}

interface Drifts {
  allocation: string[];
  bundleStock: string[];
  listing: string[];
  priceListListing: string[];
  surcharge: string[];
  unusedPriceList: string[];
}

interface SharedFixture {
  baseId: string;
  initialPrice: number;
  initialVersion: number;
  newStoreHandle?: string;
  newStoreName?: string;
  optionIds: { pepper: string; salt: string };
  packId: string;
  packVariantId: string;
  pepperVariantId: string;
  saltVariantId: string;
  sent: ReturnType<typeof sentSlots>;
  sisterId: string;
}

interface SharedTrial {
  actions: Action[];
  fx: SharedFixture;
  newStoreId: string | null;
  outcomes: Outcome[];
}

interface SharedSnap {
  actions: Action[];
  base: StoreView;
  baseId: string;
  initialPrice: number;
  initialVersion: number;
  outcomes: Outcome[];
  pack: AdminPack;
  packId: string;
  sister: StoreView;
  sisterId: string;
}

interface S5Snap {
  actions: Action[];
  base: StoreView;
  baseId: string;
  initialPrice: number;
  initialVersion: number;
  listRows: {
    priceListId: string;
    priceMax: number;
    priceMin: number;
    variantCount: number;
  }[];
  newStore: StoreView | null;
  newStoreId: string | null;
  outcomes: Outcome[];
  pack: AdminPack;
  packId: string;
  priceRows: {
    amount: number;
    priceListId: string;
    variantId: string;
  }[];
  sister: StoreView;
  sisterId: string;
  storeLists: {
    base: string | null;
    newStore: string | null;
    sister: string | null;
  };
  surchargeRows: {
    amount: number;
    optionId: string;
    priceListId: string;
  }[];
}

interface S6Snap {
  actions: Action[];
  initialPrice: number;
  initialVersion: number;
  outcomes: Outcome[];
  pack: AdminPack;
  packId: string;
  store: StoreView;
  storeId: string;
}

interface Snap {
  drifts: Drifts;
  s1: SharedSnap;
  s2: SharedSnap;
  s3: SharedSnap;
  s4: SharedSnap;
  s5: S5Snap;
  s6: S6Snap;
}

interface Reply {
  status: number;
}

interface Trial {
  cache: {
    s1: SharedSnap | null;
    s2: SharedSnap | null;
    s3: SharedSnap | null;
    s4: SharedSnap | null;
    s5: S5Snap | null;
    s6: S6Snap | null;
  };
  dirty: {
    s1: boolean;
    s2: boolean;
    s3: boolean;
    s4: boolean;
    s5: boolean;
    s6: boolean;
  };
  s1: SharedTrial;
  s2: SharedTrial;
  s3: SharedTrial;
  s4: SharedTrial;
  s5: SharedTrial;
  s6: SharedTrial;
}

interface RawShelfItem {
  id?: string;
  priceMax?: number | null;
  priceMin?: number | null;
  stockState?: string | null;
}

interface RawShopOption {
  price?: number | null;
  surcharge?: number;
  variantId?: string | null;
}

interface RawShopVariant {
  currency?: string;
  fromPrice?: number;
  price?: number;
  slots?: { options?: RawShopOption[] }[];
  stockState?: string;
  value?: number | null;
}

interface RawShopProduct {
  kind?: string;
  priceMax?: number | null;
  priceMin?: number | null;
  variants?: RawShopVariant[];
}

interface RawAdminOption {
  surcharges?: Record<string, number>;
  variantId?: string | null;
}

interface RawAdminVariant {
  prices?: Record<string, number>;
  slots?: {
    options?: RawAdminOption[];
    quantity?: number;
  }[];
}

interface RawAdminProduct {
  kind?: string;
  status?: string;
  variants?: RawAdminVariant[];
  version?: number;
}

interface RawAdminListItem {
  carried?: boolean | null;
  priceMax?: number | null;
  priceMin?: number | null;
}

interface MadeSpice {
  productId: string;
  variantId: string;
}

interface MadeSpices {
  pepper: MadeSpice;
  salt: MadeSpice;
}

interface MadePack {
  optionIds: { pepper: string; salt: string };
  packId: string;
  packVariantId: string;
  sent: ReturnType<typeof sentSlots>;
  version: number;
}

async function ready() {
  const locations = treaty(locationRouter, { headers: { cookie } });
  const pools = treaty(stockPoolRouter, { headers: { cookie } })[
    "stock-pools"
  ];
  const { data: location, error: locationError } = await locations.locations.post(
    { name: `Tear location ${randomLowerString(8)}` },
  );
  if (locationError || !location) {
    throw new Error(`location create failed: ${locationError?.status}`);
  }
  const { data: pool, error: poolError } = await pools.post({
    name: `Tear pool ${randomLowerString(8)}`,
    locations: [location.id],
  });
  if (poolError || !pool) {
    throw new Error(`pool create failed: ${poolError?.status}`);
  }
  return { poolBId: pool.id };
}

let readyPromise: ReturnType<typeof ready> | undefined;
const ensureReady = () => {
  readyPromise ??= ready();
  return readyPromise;
};

const errorValue = (error: unknown): Record<string, unknown> => {
  if (!error || typeof error !== "object" || !("value" in error)) {
    return {};
  }
  const value = (error as { value?: unknown }).value;
  return value && typeof value === "object"
    ? (value as Record<string, unknown>)
    : {};
};

const errorCode = (error: unknown): string | null => {
  const value = errorValue(error);
  return typeof value.code === "string" ? value.code : null;
};

const problemCodes = (error: unknown): string[] => {
  const value = errorValue(error);
  const details = value.details;
  if (!details || typeof details !== "object") {
    return [];
  }
  const problems = (details as { problems?: unknown }).problems;
  if (!Array.isArray(problems)) {
    return [];
  }
  return problems
    .flatMap((problem) =>
      problem &&
      typeof problem === "object" &&
      typeof (problem as { code?: unknown }).code === "string"
        ? [(problem as { code: string }).code]
        : [],
    )
    .toSorted();
};

const kindOf = (action: Action): string => {
  if (action.s === "s1") {
    return `edit-${action.label}`;
  }
  if (action.s === "s4") {
    return `leave-${action.label}`;
  }
  return action.op;
};

const sortedOutcomes = (outcomes: Outcome[]) =>
  outcomes.toSorted((a, b) =>
    `${a.kind}:${a.status}:${a.code ?? ""}:${a.amount ?? ""}:${a.problems.join(",")}`.localeCompare(
      `${b.kind}:${b.status}:${b.code ?? ""}:${b.amount ?? ""}:${b.problems.join(",")}`,
    ),
  );

const sortedPrices = (prices: Record<string, number>) =>
  Object.fromEntries(
    Object.entries(prices).sort(([a], [b]) => a.localeCompare(b)),
  );

const samePrices = (
  actual: Record<string, number>,
  expected: Record<string, number>,
) => JSON.stringify(sortedPrices(actual)) === JSON.stringify(sortedPrices(expected));

const sameShelf = (actual: ShelfItem[], expected: ShelfItem[]) =>
  JSON.stringify(actual) ===
  JSON.stringify(
    expected.toSorted((a, b) => a.id.localeCompare(b.id)),
  );

const shelfRow = (
  id: string,
  priceMin: number,
  priceMax: number,
  stockState: string,
): ShelfItem => ({ id, priceMin, priceMax, stockState });

const createStore = async (
  suffix: string,
  label: string,
  extra: { prices?: { shareWith: string }; stockPoolId?: string } = {},
) => {
  const handle = `shop-${suffix}-${label}`;
  const { data, error } = await adminStores.stores.post({
    name: `Shop ${label} ${suffix}`,
    handle,
    locales: [LOCALE],
    defaultLocale: LOCALE,
    currency: "EUR",
    ...extra,
  });
  if (error || !data) {
    throw new Error(`store ${label} create failed: ${error?.status}`);
  }
  return data;
};

const makeSpices = async (
  suffix: string,
  label: string,
  storeId: string,
  quantity: number,
): Promise<MadeSpices> => {
  const category = await createTestCategory({
    testDb,
    attributeCount: 1,
    attributeValueCount: 2,
  });
  const [first, second] = category.attributes[0]?.values ?? [];
  if (!(first && second)) {
    throw new Error("category values missing");
  }
  const { data, error } = await adminProducts.products.post({
    translations: translated(`spice ${label} ${suffix}`),
    status: "PUBLISHED",
    categoryId: category.id,
    images: [{ position: 0, file: file(imagePath) }],
    ...ownStock([
      {
        prices: [{ storeId, amount: 400 }],
        inventory: { quantity },
        attributeValueIds: [first.id],
      },
      {
        prices: [{ storeId, amount: 800 }],
        inventory: { quantity },
        attributeValueIds: [second.id],
      },
    ]),
  });
  if (error || !data) {
    throw new Error(`spice ${label} create failed: ${error?.status}`);
  }
  if (data.kind !== "SINGLE") {
    throw new Error("expected a single product");
  }
  const salt = data.variants.find(
    (variant) => variant.prices[storeId] === 400,
  );
  const pepper = data.variants.find(
    (variant) => variant.prices[storeId] === 800,
  );
  if (!(salt && pepper)) {
    throw new Error("spice variants missing");
  }
  return {
    pepper: { productId: data.id, variantId: pepper.id },
    salt: { productId: data.id, variantId: salt.id },
  };
};

const makePack = async ({
  label,
  pepper,
  salt,
  status,
  storeId,
  suffix,
}: {
  label: string;
  pepper: MadeSpice;
  salt: MadeSpice;
  status: "DRAFT" | "PUBLISHED";
  storeId: string;
  suffix: string;
}): Promise<MadePack> => {
  const { data, error } = await adminProducts.products.post({
    kind: "BUNDLE",
    translations: translated(`coffret ${label} ${suffix}`),
    status,
    images: [{ position: 0, file: file(imagePath) }],
    variants: [
      {
        prices: [{ storeId, amount: 1000 }],
        names: named(`coffret ${label}`),
        slots: [
          {
            quantity: 1,
            options: [
              {
                variantId: salt.variantId,
                surcharges: [{ storeId, amount: 100 }],
              },
              {
                variantId: pepper.variantId,
                surcharges: [{ storeId, amount: 250 }],
              },
            ],
          },
        ],
      },
    ],
  });
  if (error || !data) {
    throw new Error(`pack ${label} create failed: ${error?.status}`);
  }
  if (data.kind !== "BUNDLE") {
    throw new Error("expected a pack");
  }
  const variant = data.variants[0];
  if (!variant) {
    throw new Error("pack variant missing");
  }
  const slot = variant.slots[0];
  if (!slot) {
    throw new Error("pack slot missing");
  }
  const saltOption = slot.options.find(
    (option) => "variantId" in option && option.variantId === salt.variantId,
  );
  const pepperOption = slot.options.find(
    (option) =>
      "variantId" in option && option.variantId === pepper.variantId,
  );
  if (!(saltOption && pepperOption)) {
    throw new Error("pack option ids missing");
  }
  const optionIds = { pepper: pepperOption.id, salt: saltOption.id };
  return {
    optionIds,
    packId: data.id,
    packVariantId: variant.id,
    sent: sentSlots(variant),
    version: data.version,
  };
};

const readAdminPack = async (fx: SharedFixture): Promise<AdminPack> => {
  const { data, error } = await adminProducts
    .products({ id: fx.packId })
    .get({ query: { locale: LOCALE } });
  if (error || !data) {
    throw new Error(`pack ${fx.packId} read failed: ${error?.status}`);
  }
  const raw = data as unknown as RawAdminProduct;
  if (raw.kind !== "BUNDLE") {
    throw new Error("expected a bundle");
  }
  const variant = raw.variants?.[0];
  const slot = variant?.slots?.[0];
  const options = variant?.slots?.flatMap((one) => one.options ?? []) ?? [];
  const surchargesOf = (variantId: string) => {
    const option = options.find((one) => one.variantId === variantId);
    return sortedPrices(option?.surcharges ?? {});
  };
  return {
    prices: sortedPrices(variant?.prices ?? {}),
    productStatus: raw.status ?? "",
    quantity: slot?.quantity ?? 0,
    surcharges: {
      pepper: surchargesOf(fx.pepperVariantId),
      salt: surchargesOf(fx.saltVariantId),
    },
    version: raw.version ?? 0,
  };
};

const readStoreView = async (
  fx: SharedFixture,
  storeId: string,
  includeAdminList: boolean,
): Promise<StoreView> => {
  const [storeRes, shelfRes, productRes, adminListRes] = await Promise.all([
    adminStores.stores({ storeId }).get(),
    anyoneStores
      .stores({ storeId })
      .products.get({
        query: { locale: LOCALE, ids: [fx.packId], take: 1 },
      }),
    anyoneStores
      .stores({ storeId })
      .products({ id: fx.packId })
      .get({ query: { locale: LOCALE } }),
    includeAdminList
      ? adminProducts.products.get({
          query: { locale: LOCALE, storeId, ids: [fx.packId], take: 1 },
        })
      : Promise.resolve(null),
  ]);
  if (storeRes.error || !storeRes.data) {
    throw new Error(`store ${storeId} read failed: ${storeRes.status}`);
  }
  if (shelfRes.error || !shelfRes.data) {
    throw new Error(`shelf ${storeId} read failed: ${shelfRes.status}`);
  }
  const shelf = (shelfRes.data as unknown as RawShelfItem[])
    .map((item) => ({
      id: item.id ?? "",
      priceMin: item.priceMin ?? null,
      priceMax: item.priceMax ?? null,
      stockState: item.stockState ?? null,
    }))
    .toSorted((a, b) => a.id.localeCompare(b.id));
  const productRaw = productRes.data as unknown as
    | RawShopProduct
    | null
    | undefined;
  let product: ShopProduct = {
    currency: null,
    fromPrice: null,
    price: null,
    priceMax: null,
    priceMin: null,
    status: productRes.status,
    stockState: null,
    surcharges: { pepper: null, salt: null },
    value: null,
  };
  if (productRes.status === 200 && productRaw?.kind === "BUNDLE") {
    const variant = productRaw.variants?.[0];
    const options =
      variant?.slots?.flatMap((one) => one.options ?? []) ?? [];
    const surchargeOf = (variantId: string) =>
      options.find((one) => one.variantId === variantId)?.surcharge ?? null;
    product = {
      currency: variant?.currency ?? null,
      fromPrice: variant?.fromPrice ?? null,
      price: variant?.price ?? null,
      priceMax: productRaw.priceMax ?? null,
      priceMin: productRaw.priceMin ?? null,
      status: productRes.status,
      stockState: variant?.stockState ?? null,
      surcharges: {
        pepper: surchargeOf(fx.pepperVariantId),
        salt: surchargeOf(fx.saltVariantId),
      },
      value: variant?.value ?? null,
    };
  }
  let adminList: AdminListRow | null = null;
  if (includeAdminList && adminListRes) {
    if (adminListRes.error || !adminListRes.data) {
      throw new Error(
        `admin list ${storeId} read failed: ${adminListRes.status}`,
      );
    }
    const item = (adminListRes.data as unknown as RawAdminListItem[])[0];
    adminList = item
      ? {
          carried: item.carried ?? null,
          priceMax: item.priceMax ?? null,
          priceMin: item.priceMin ?? null,
        }
      : null;
  }
  return {
    pack: { adminList, product, shelf },
    shares: (storeRes.data.sharesPricesWith ?? []).toSorted(),
  };
};

const driftsNow = async (): Promise<Drifts> => {
  const [allocation, bundleStock, listing, priceListListing, surcharge, unused] =
    await Promise.all([
      allocationDrift(testDb),
      bundleStockDrift(testDb),
      listingDrift(testDb),
      priceListListingDrift(testDb),
      surchargeDrift(testDb),
      unusedPriceListDrift(testDb),
    ]);
  return {
    allocation: allocation.map(String),
    bundleStock: bundleStock.map(String),
    listing: listing.map(String),
    priceListListing: priceListListing.map(
      ({ priceListId, productId }) => `${priceListId}:${productId}`,
    ),
    surcharge: surcharge.map(String),
    unusedPriceList: unused.map(({ id }) => id),
  };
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

const observeS1 = async (trial: Trial): Promise<SharedSnap> => {
  const fx = trial.s1.fx;
  const [pack, base, sister] = await Promise.all([
    readAdminPack(fx),
    readStoreView(fx, fx.baseId, true),
    readStoreView(fx, fx.sisterId, true),
  ]);
  return {
    actions: trial.s1.actions,
    base,
    baseId: fx.baseId,
    initialPrice: fx.initialPrice,
    initialVersion: fx.initialVersion,
    outcomes: sortedOutcomes(trial.s1.outcomes),
    pack,
    packId: fx.packId,
    sister,
    sisterId: fx.sisterId,
  };
};

const observeShared = async (
  trial: SharedTrial,
  includeAdminList = false,
): Promise<SharedSnap> => {
  const fx = trial.fx;
  const [pack, base, sister] = await Promise.all([
    readAdminPack(fx),
    readStoreView(fx, fx.baseId, includeAdminList),
    readStoreView(fx, fx.sisterId, includeAdminList),
  ]);
  return {
    actions: trial.actions,
    base,
    baseId: fx.baseId,
    initialPrice: fx.initialPrice,
    initialVersion: fx.initialVersion,
    outcomes: sortedOutcomes(trial.outcomes),
    pack,
    packId: fx.packId,
    sister,
    sisterId: fx.sisterId,
  };
};

const observeS5 = async (trial: Trial): Promise<S5Snap> => {
  const fx = trial.s5.fx;
  const newStoreId = trial.s5.newStoreId;
  const storeIds = [
    fx.baseId,
    fx.sisterId,
    ...(newStoreId ? [newStoreId] : []),
  ];
  const [
    pack,
    base,
    sister,
    newStore,
    storeRows,
    priceRowsRaw,
    surchargeRowsRaw,
    listRowsRaw,
  ] = await Promise.all([
    readAdminPack(fx),
    readStoreView(fx, fx.baseId, true),
    readStoreView(fx, fx.sisterId, true),
    newStoreId ? readStoreView(fx, newStoreId, true) : Promise.resolve(null),
    testDb.db
      .select({ id: storeTable.id, priceListId: storeTable.priceListId })
      .from(storeTable)
      .where(inArray(storeTable.id, storeIds)),
    testDb.db
      .select({
        amount: priceTable.amount,
        priceListId: priceTable.priceListId,
        variantId: priceTable.variantId,
      })
      .from(priceTable)
      .where(
        inArray(priceTable.variantId, [
          fx.packVariantId,
          fx.saltVariantId,
          fx.pepperVariantId,
        ]),
      ),
    testDb.db
      .select({
        amount: bundleOptionPriceTable.amount,
        optionId: bundleOptionPriceTable.optionId,
        priceListId: bundleOptionPriceTable.priceListId,
      })
      .from(bundleOptionPriceTable)
      .where(
        inArray(bundleOptionPriceTable.optionId, [
          fx.optionIds.salt,
          fx.optionIds.pepper,
        ]),
      ),
    testDb.db
      .select({
        priceListId: priceListListingTable.priceListId,
        priceMax: priceListListingTable.priceMax,
        priceMin: priceListListingTable.priceMin,
        variantCount: priceListListingTable.variantCount,
      })
      .from(priceListListingTable)
      .where(eq(priceListListingTable.productId, fx.packId)),
  ]);
  const listOf = (id: string | null) =>
    id ? (storeRows.find((row) => row.id === id)?.priceListId ?? null) : null;
  return {
    actions: trial.s5.actions,
    base,
    baseId: fx.baseId,
    initialPrice: fx.initialPrice,
    initialVersion: fx.initialVersion,
    listRows: listRowsRaw
      .map(({ priceListId, priceMax, priceMin, variantCount }) => ({
        priceListId,
        priceMax,
        priceMin,
        variantCount,
      }))
      .toSorted((a, b) => a.priceListId.localeCompare(b.priceListId)),
    newStore,
    newStoreId,
    outcomes: sortedOutcomes(trial.s5.outcomes),
    pack,
    packId: fx.packId,
    priceRows: priceRowsRaw
      .map(({ amount, priceListId, variantId }) => ({
        amount,
        priceListId,
        variantId,
      }))
      .toSorted((a, b) =>
        `${a.variantId}:${a.priceListId}`.localeCompare(
          `${b.variantId}:${b.priceListId}`,
        ),
      ),
    sister,
    sisterId: fx.sisterId,
    storeLists: {
      base: listOf(fx.baseId),
      newStore: listOf(newStoreId),
      sister: listOf(fx.sisterId),
    },
    surchargeRows: surchargeRowsRaw
      .map(({ amount, optionId, priceListId }) => ({
        amount,
        optionId,
        priceListId,
      }))
      .toSorted((a, b) =>
        `${a.optionId}:${a.priceListId}`.localeCompare(
          `${b.optionId}:${b.priceListId}`,
        ),
      ),
  };
};

const observeS6 = async (trial: Trial): Promise<S6Snap> => {
  const fx = trial.s6.fx;
  const [pack, store] = await Promise.all([
    readAdminPack(fx),
    readStoreView(fx, fx.baseId, false),
  ]);
  return {
    actions: trial.s6.actions,
    initialPrice: fx.initialPrice,
    initialVersion: fx.initialVersion,
    outcomes: sortedOutcomes(trial.s6.outcomes),
    pack,
    packId: fx.packId,
    store,
    storeId: fx.baseId,
  };
};

const patchPack = async (
  fx: SharedFixture,
  version: number,
  storeId: string,
  amount: number,
  slots?: ReturnType<typeof sentSlots>,
) => {
  const update = {
    id: fx.packVariantId,
    prices: { update: [{ storeId, amount }] },
    ...(slots ? { slots } : {}),
  };
  const { error, status } = await adminProducts
    .products({ id: fx.packId })
    .patch(
      { variants: { update: [update] } },
      { headers: { "x-version": version } },
    );
  return { error, status };
};

const outcomeOf = (
  amount: number | null,
  result: { error: unknown; status: number },
  kind: string,
): Outcome => ({
  amount,
  code: errorCode(result.error),
  kind,
  problems: problemCodes(result.error),
  status: result.status,
});

const world = host<Trial, Action, Reply, Snap>({
  open: async () => {
    installStubs();
    const base = await ensureReady();
    const current = trialSequence;
    trialSequence += 1;
    const suffix = `${lettersOf(current)}${randomLowerString(8)}`;

    const [s1Base, s2Base, s3Base, s4Base, s5Base, s6Base] =
      await Promise.all([
        createStore(suffix, "s1base"),
        createStore(suffix, "s2base"),
        createStore(suffix, "s3base"),
        createStore(suffix, "s4base"),
        createStore(suffix, "s5base"),
        createStore(suffix, "s6base"),
      ]);

    const [s1Sister, s2Sister, s3Sister, s4Sister, s5Sister] =
      await Promise.all([
        createStore(suffix, "s1sis", { prices: { shareWith: s1Base.id } }),
        createStore(suffix, "s2sis", { prices: { shareWith: s2Base.id } }),
        createStore(suffix, "s3sis", { prices: { shareWith: s3Base.id } }),
        createStore(suffix, "s4sis", { prices: { shareWith: s4Base.id } }),
        createStore(suffix, "s5sis", {
          prices: { shareWith: s5Base.id },
          stockPoolId: base.poolBId,
        }),
      ]);

    const [s1Spices, s2Spices, s3Spices, s4Spices, s5Spices, s6Spices] =
      await Promise.all([
        makeSpices(suffix, "one", s1Base.id, 10),
        makeSpices(suffix, "two", s2Base.id, 10),
        makeSpices(suffix, "three", s3Base.id, 10),
        makeSpices(suffix, "four", s4Base.id, 10),
        makeSpices(suffix, "five", s5Base.id, 10),
        makeSpices(suffix, "six", s6Base.id, 10),
      ]);

    const [s1Pack, s2Pack, s3Pack, s4Pack, s5Pack, s6Pack] =
      await Promise.all([
        makePack({
          label: "one",
          pepper: s1Spices.pepper,
          salt: s1Spices.salt,
          status: "PUBLISHED",
          storeId: s1Base.id,
          suffix,
        }),
        makePack({
          label: "two",
          pepper: s2Spices.pepper,
          salt: s2Spices.salt,
          status: "PUBLISHED",
          storeId: s2Base.id,
          suffix,
        }),
        makePack({
          label: "three",
          pepper: s3Spices.pepper,
          salt: s3Spices.salt,
          status: "PUBLISHED",
          storeId: s3Base.id,
          suffix,
        }),
        makePack({
          label: "four",
          pepper: s4Spices.pepper,
          salt: s4Spices.salt,
          status: "PUBLISHED",
          storeId: s4Base.id,
          suffix,
        }),
        makePack({
          label: "five",
          pepper: s5Spices.pepper,
          salt: s5Spices.salt,
          status: "PUBLISHED",
          storeId: s5Base.id,
          suffix,
        }),
        makePack({
          label: "six",
          pepper: s6Spices.pepper,
          salt: s6Spices.salt,
          status: "DRAFT",
          storeId: s6Base.id,
          suffix,
        }),
      ]);

    const sharedFx = (
      baseStore: { id: string },
      sisterStore: { id: string },
      salt: MadeSpice,
      pepper: MadeSpice,
      pack: MadePack,
    ): SharedFixture => ({
      baseId: baseStore.id,
      initialPrice: 1000,
      initialVersion: pack.version,
      optionIds: pack.optionIds,
      packId: pack.packId,
      packVariantId: pack.packVariantId,
      pepperVariantId: pepper.variantId,
      saltVariantId: salt.variantId,
      sent: pack.sent,
      sisterId: sisterStore.id,
    });

    const s5Handle = `shop-${suffix}-s5new`;
    const s5Name = `Shop s5new ${suffix}`;
    const s1Fx = sharedFx(
      s1Base,
      s1Sister,
      s1Spices.salt,
      s1Spices.pepper,
      s1Pack,
    );
    const s2Fx = sharedFx(
      s2Base,
      s2Sister,
      s2Spices.salt,
      s2Spices.pepper,
      s2Pack,
    );
    const s3Fx = sharedFx(
      s3Base,
      s3Sister,
      s3Spices.salt,
      s3Spices.pepper,
      s3Pack,
    );
    const s4Fx = sharedFx(
      s4Base,
      s4Sister,
      s4Spices.salt,
      s4Spices.pepper,
      s4Pack,
    );
    const s5Fx: SharedFixture = {
      ...sharedFx(
        s5Base,
        s5Sister,
        s5Spices.salt,
        s5Spices.pepper,
        s5Pack,
      ),
      newStoreHandle: s5Handle,
      newStoreName: s5Name,
    };
    const s6Fx = sharedFx(
      s6Base,
      s6Base,
      s6Spices.salt,
      s6Spices.pepper,
      s6Pack,
    );

    const s1Actions: Action[] = [
      {
        s: "s1",
        op: "edit",
        label: "base",
        amount: 1100,
        version: s1Pack.version,
      },
      {
        s: "s1",
        op: "edit",
        label: "sister",
        amount: 1200,
        version: s1Pack.version,
      },
    ];
    const s2Actions: Action[] = [
      { s: "s2", op: "detach" },
      { s: "s2", op: "edit", amount: 1300, version: s2Pack.version },
    ];
    const s3Actions: Action[] = [
      { s: "s3", op: "leave" },
      { s: "s3", op: "edit", amount: 1200, version: s3Pack.version },
    ];
    const s4Actions: Action[] = [
      { s: "s4", op: "leave", label: "base" },
      { s: "s4", op: "leave", label: "sister" },
    ];
    const s5Actions: Action[] = [
      { s: "s5", op: "create" },
      { s: "s5", op: "edit", amount: 1400, version: s5Pack.version },
    ];
    const s6Actions: Action[] = [
      { s: "s6", op: "publish", version: s6Pack.version },
      { s: "s6", op: "leave" },
    ];

    return {
      cache: {
        s1: null,
        s2: null,
        s3: null,
        s4: null,
        s5: null,
        s6: null,
      },
      dirty: {
        s1: true,
        s2: true,
        s3: true,
        s4: true,
        s5: true,
        s6: true,
      },
      s1: { actions: s1Actions, fx: s1Fx, newStoreId: null, outcomes: [] },
      s2: { actions: s2Actions, fx: s2Fx, newStoreId: null, outcomes: [] },
      s3: { actions: s3Actions, fx: s3Fx, newStoreId: null, outcomes: [] },
      s4: { actions: s4Actions, fx: s4Fx, newStoreId: null, outcomes: [] },
      s5: { actions: s5Actions, fx: s5Fx, newStoreId: null, outcomes: [] },
      s6: { actions: s6Actions, fx: s6Fx, newStoreId: null, outcomes: [] },
    };
  },

  act: async (trial, action) => {
    if (action.s === "s1") {
      const fx = trial.s1.fx;
      const storeId = action.label === "base" ? fx.baseId : fx.sisterId;
      const result = await patchPack(
        fx,
        action.version,
        storeId,
        action.amount,
      );
      trial.s1.outcomes.push(
        outcomeOf(action.amount, result, kindOf(action)),
      );
      trial.dirty.s1 = true;
      return { status: result.status };
    }
    if (action.s === "s2") {
      const fx = trial.s2.fx;
      let result: { error: unknown; status: number };
      if (action.op === "detach") {
        result = await adminStores
          .stores({ storeId: fx.sisterId })
          .patch({ prices: { copyFrom: fx.sisterId } });
      } else if (action.op === "edit") {
        result = await patchPack(fx, action.version, fx.baseId, action.amount, [
          ...fx.sent.map((slot) => ({ ...slot, quantity: 2 })),
        ]);
      } else {
        result = await patchPack(
          fx,
          action.version,
          fx.baseId,
          action.amount,
        );
      }
      trial.s2.outcomes.push(
        outcomeOf(
          action.op === "detach" ? null : action.amount,
          result,
          kindOf(action),
        ),
      );
      trial.dirty.s2 = true;
      return { status: result.status };
    }
    if (action.s === "s3") {
      const fx = trial.s3.fx;
      const result =
        action.op === "leave"
          ? await adminStores
              .stores({ storeId: fx.baseId })
              .patch({ prices: {} })
          : await patchPack(fx, action.version, fx.baseId, action.amount);
      trial.s3.outcomes.push(
        outcomeOf(
          action.op === "leave" ? null : action.amount,
          result,
          kindOf(action),
        ),
      );
      trial.dirty.s3 = true;
      return { status: result.status };
    }
    if (action.s === "s4") {
      const fx = trial.s4.fx;
      const storeId = action.label === "base" ? fx.baseId : fx.sisterId;
      const result = await adminStores
        .stores({ storeId })
        .patch({ prices: {} });
      trial.s4.outcomes.push(outcomeOf(null, result, kindOf(action)));
      trial.dirty.s4 = true;
      return { status: result.status };
    }
    if (action.s === "s5") {
      const fx = trial.s5.fx;
      if (action.op === "create") {
        const { data, error, status } = await adminStores.stores.post({
          name: fx.newStoreName ?? "",
          handle: fx.newStoreHandle ?? "",
          locales: [LOCALE],
          defaultLocale: LOCALE,
          currency: "EUR",
          prices: { shareWith: fx.baseId },
        });
        if (data) {
          trial.s5.newStoreId = data.id;
        }
        trial.s5.outcomes.push(
          outcomeOf(null, { error, status }, kindOf(action)),
        );
        trial.dirty.s5 = true;
        return { status };
      }
      const result = await patchPack(
        fx,
        action.version,
        fx.baseId,
        action.amount,
      );
      trial.s5.outcomes.push(
        outcomeOf(action.amount, result, kindOf(action)),
      );
      trial.dirty.s5 = true;
      return { status: result.status };
    }
    const fx = trial.s6.fx;
    const result =
      action.op === "publish"
        ? await adminProducts
            .products({ id: fx.packId })
            .patch(
              { status: "PUBLISHED" },
              { headers: { "x-version": action.version } },
            )
        : await adminStores
            .stores({ storeId: fx.baseId })
            .patch({ prices: {} });
    trial.s6.outcomes.push(outcomeOf(null, result, kindOf(action)));
    trial.dirty.s6 = true;
    return { status: result.status };
  },

  observe: async (trial) => {
    let s1 = trial.cache.s1;
    if (!s1 || trial.dirty.s1) {
      s1 = await observeS1(trial);
      trial.cache.s1 = s1;
      trial.dirty.s1 = false;
    }
    let s2 = trial.cache.s2;
    if (!s2 || trial.dirty.s2) {
      s2 = await observeShared(trial.s2);
      trial.cache.s2 = s2;
      trial.dirty.s2 = false;
    }
    let s3 = trial.cache.s3;
    if (!s3 || trial.dirty.s3) {
      s3 = await observeShared(trial.s3);
      trial.cache.s3 = s3;
      trial.dirty.s3 = false;
    }
    let s4 = trial.cache.s4;
    if (!s4 || trial.dirty.s4) {
      s4 = await observeShared(trial.s4);
      trial.cache.s4 = s4;
      trial.dirty.s4 = false;
    }
    let s5 = trial.cache.s5;
    if (!s5 || trial.dirty.s5) {
      s5 = await observeS5(trial);
      trial.cache.s5 = s5;
      trial.dirty.s5 = false;
    }
    let s6 = trial.cache.s6;
    if (!s6 || trial.dirty.s6) {
      s6 = await observeS6(trial);
      trial.cache.s6 = s6;
      trial.dirty.s6 = false;
    }
    if (!(s1 && s2 && s3 && s4 && s5 && s6)) {
      throw new Error("snapshot missing");
    }
    const drifts = await driftsNow();
    return { drifts, s1, s2, s3, s4, s5, s6 };
  },

  close: () => {},
});

const outcomeOfKind = (outcomes: Outcome[], kind: string) =>
  outcomes.find((outcome) => outcome.kind === kind);

const assertShelf = (
  actual: ShelfItem[],
  expected: ShelfItem[],
  name: string,
  message: string,
) => {
  assert(
    sameShelf(actual, expected),
    name,
    `${message}: ${JSON.stringify(actual)} != ${JSON.stringify(expected)}`,
  );
};

const assertShop = (
  actual: ShopProduct,
  expected: {
    currency: string;
    fromPrice: number;
    pepper: number;
    price: number;
    priceMax: number;
    priceMin: number;
    salt: number;
    stockState: string;
    value: number;
  },
  name: string,
) => {
  assert(actual.status === 200, `${name}-status`, `${actual.status}`);
  assert(
    actual.currency === expected.currency,
    `${name}-currency`,
    `${actual.currency}`,
  );
  assert(
    actual.price === expected.price,
    `${name}-price`,
    `${actual.price} != ${expected.price}`,
  );
  assert(
    actual.fromPrice === expected.fromPrice,
    `${name}-from-price`,
    `${actual.fromPrice} != ${expected.fromPrice}`,
  );
  assert(
    actual.value === expected.value,
    `${name}-value`,
    `${actual.value} != ${expected.value}`,
  );
  assert(
    actual.stockState === expected.stockState,
    `${name}-stock-state`,
    `${actual.stockState} != ${expected.stockState}`,
  );
  assert(
    actual.priceMin === expected.priceMin &&
      actual.priceMax === expected.priceMax,
    `${name}-price-range`,
    `${actual.priceMin}/${actual.priceMax} != ${expected.priceMin}/${expected.priceMax}`,
  );
  assert(
    actual.surcharges.salt === expected.salt &&
      actual.surcharges.pepper === expected.pepper,
    `${name}-surcharges`,
    JSON.stringify(actual.surcharges),
  );
};

const assertHidden = (actual: ShopProduct, name: string) => {
  assert(actual.status === 404, `${name}-status`, `${actual.status}`);
  assert(
    actual.price === null &&
      actual.fromPrice === null &&
      actual.value === null &&
      actual.currency === null &&
      actual.stockState === null &&
      actual.priceMin === null &&
      actual.priceMax === null &&
      actual.surcharges.salt === null &&
      actual.surcharges.pepper === null,
    `${name}-fields`,
    JSON.stringify(actual),
  );
};

const assertShares = (
  actual: string[],
  expected: string[],
  name: string,
) => {
  assert(
    JSON.stringify(actual) === JSON.stringify(expected.toSorted()),
    name,
    `${JSON.stringify(actual)} != ${JSON.stringify(expected.toSorted())}`,
  );
};

const assertAdminList = (
  actual: AdminListRow | null,
  expected: AdminListRow,
  name: string,
) => {
  assert(
    actual !== null &&
      actual.carried === expected.carried &&
      actual.priceMin === expected.priceMin &&
      actual.priceMax === expected.priceMax,
    name,
    JSON.stringify(actual),
  );
};

const assertAdminSurcharges = (
  actual: AdminPack,
  salt: Record<string, number>,
  pepper: Record<string, number>,
  name: string,
) => {
  assert(
    samePrices(actual.surcharges.salt, salt),
    `${name}-salt`,
    `${JSON.stringify(actual.surcharges.salt)} != ${JSON.stringify(salt)}`,
  );
  assert(
    samePrices(actual.surcharges.pepper, pepper),
    `${name}-pepper`,
    `${JSON.stringify(actual.surcharges.pepper)} != ${JSON.stringify(pepper)}`,
  );
};

export default test<Action, {}, { world: typeof world }>({
  id: "pack-store-sharing-races",
  description:
    "Packs priced per store across shared price lists, detaching, leaving and new stores stay exact in prices, surcharges, shelves, storefront views and derived rows.",
  maxSteps: 16,
  concurrency: 2,
  hosts: { world },
  state: () => ({}),
  choices(w): Choice<Action>[] {
    const s = w.snapshots.world;
    const pending = (snap: SharedSnap | S6Snap) =>
      snap.actions.filter(
        (action) =>
          !snap.outcomes.some(
            (outcome) => outcome.kind === kindOf(action),
          ),
      );
    const s1 = pending(s.s1);
    if (s1.length) {
      return s1.map((action) => choice<Action>(action));
    }
    const s2 = pending(s.s2);
    if (s2.length) {
      return s2.map((action) => choice<Action>(action));
    }
    if (
      outcomeOfKind(s.s2.outcomes, "detach") &&
      outcomeOfKind(s.s2.outcomes, "edit") &&
      !outcomeOfKind(s.s2.outcomes, "isolate")
    ) {
      return [
        choice<Action>({
          s: "s2",
          op: "isolate",
          amount: 1500,
          version: s.s2.pack.version,
        }),
      ];
    }
    const s3 = pending(s.s3);
    if (s3.length) {
      return s3.map((action) => choice<Action>(action));
    }
    const s4 = pending(s.s4);
    if (s4.length) {
      return s4.map((action) => choice<Action>(action));
    }
    const s5 = pending(s.s5);
    if (s5.length) {
      return s5.map((action) => choice<Action>(action));
    }
    return pending(s.s6).map((action) => choice<Action>(action));
  },
  act(w, action) {
    w.hosts.world.send(action);
  },
  check(w) {
    const s = w.snapshots.world;
    assert(
      s.drifts.listing.length === 0,
      "no-listing-drift",
      s.drifts.listing.join(","),
    );
    assert(
      s.drifts.priceListListing.length === 0,
      "no-price-list-listing-drift",
      s.drifts.priceListListing.join(","),
    );
    assert(
      s.drifts.unusedPriceList.length === 0,
      "no-unused-price-list-drift",
      s.drifts.unusedPriceList.join(","),
    );
    assert(
      s.drifts.allocation.length === 0,
      "no-allocation-drift",
      s.drifts.allocation.join(","),
    );
    assert(
      s.drifts.surcharge.length === 0,
      "no-surcharge-drift",
      s.drifts.surcharge.join(","),
    );
    assert(
      s.drifts.bundleStock.length === 0,
      "no-bundle-stock-drift",
      s.drifts.bundleStock.join(","),
    );
    {
      const x = s.s1;
      for (const outcome of x.outcomes) {
        assert(
          outcome.status === 200 ||
            (outcome.status === 409 &&
              outcome.code === "VERSION_CONFLICT"),
          "s1-edit-status",
          `${outcome.kind} ${outcome.status}:${outcome.code}`,
        );
      }
      const wins = x.outcomes.filter((outcome) => outcome.status === 200);
      assert(wins.length <= 1, "s1-at-most-one-winner", `${wins.length}`);
      if (x.outcomes.length > 0) {
        assert(wins.length === 1, "s1-one-winner", JSON.stringify(x.outcomes));
      }
      const price = wins[0]?.amount ?? x.initialPrice;
      const from = price + 100;
      assert(
        x.pack.prices[x.baseId] === price &&
          x.pack.prices[x.sisterId] === price &&
          Object.keys(x.pack.prices).length === 2,
        "s1-pack-prices",
        JSON.stringify(x.pack.prices),
      );
      assert(
        x.pack.version === x.initialVersion + (wins.length > 0 ? 1 : 0),
        "s1-version",
        `${x.pack.version}, initial ${x.initialVersion}`,
      );
      assert(x.pack.quantity === 1, "s1-quantity", `${x.pack.quantity}`);
      assertAdminSurcharges(
        x.pack,
        { [x.baseId]: 100, [x.sisterId]: 100 },
        { [x.baseId]: 250, [x.sisterId]: 250 },
        "s1-surcharges",
      );
      assertShares(x.base.shares, [x.sisterId], "s1-base-shares");
      assertShares(x.sister.shares, [x.baseId], "s1-sister-shares");
      for (const [name, view] of [
        ["base", x.base],
        ["sister", x.sister],
      ] as const) {
        assertShelf(
          view.pack.shelf,
          [shelfRow(x.packId, from, from, "in")],
          `s1-${name}-shelf`,
          `${name} shelf`,
        );
        assertShop(
          view.pack.product,
          {
            currency: "EUR",
            fromPrice: from,
            pepper: 250,
            price,
            priceMax: from,
            priceMin: from,
            salt: 100,
            stockState: "in",
            value: 400,
          },
          `s1-${name}-product`,
        );
        assertAdminList(
          view.pack.adminList,
          { carried: true, priceMax: from, priceMin: from },
          `s1-${name}-admin-list`,
        );
      }
    }
    {
      const x = s.s2;
      const detach = outcomeOfKind(x.outcomes, "detach");
      const edit = outcomeOfKind(x.outcomes, "edit");
      const isolate = outcomeOfKind(x.outcomes, "isolate");
      if (detach) {
        assert(detach.status === 200, "s2-detach-ok", `${detach.status}`);
      }
      if (edit) {
        assert(
          edit.status === 200 ||
            (edit.status === 409 && edit.code === "VERSION_CONFLICT"),
          "s2-edit-status",
          `${edit.status}:${edit.code}`,
        );
      }
      for (const outcome of x.outcomes.filter(
        (one) => one.kind === "edit",
      )) {
        assert(
          outcome.status === 200 ||
            (outcome.status === 409 &&
              outcome.code === "VERSION_CONFLICT"),
          "s2-edit-outcome-status",
          `${outcome.status}:${outcome.code}`,
        );
      }
      if (isolate) {
        assert(
          isolate.status === 200,
          "s2-isolate-ok",
          `${isolate.status}`,
        );
      }
      const detached = detach?.status === 200;
      const editWon = edit?.status === 200;
      const isolateWon = isolate?.status === 200;
      if (detached && edit && !editWon) {
        assert(
          edit.status === 409 && edit.code === "VERSION_CONFLICT",
          "s2-edit-refused-after-detach",
          `${edit.status}:${edit.code}`,
        );
      }
      const quantity = editWon ? 2 : 1;
      const basePrice = isolateWon ? 1500 : editWon ? 1300 : 1000;
      const sisterPrice = editWon ? 1300 : 1000;
      const baseFrom = basePrice + quantity * 100;
      const sisterFrom = sisterPrice + quantity * 100;
      assert(
        x.pack.prices[x.baseId] === basePrice &&
          x.pack.prices[x.sisterId] === sisterPrice &&
          Object.keys(x.pack.prices).length === 2,
        "s2-pack-prices",
        JSON.stringify(x.pack.prices),
      );
      assert(
        x.pack.version ===
          x.initialVersion +
            (detached ? 1 : 0) +
            (editWon ? 1 : 0) +
            (isolateWon ? 1 : 0),
        "s2-version",
        `${x.pack.version}, initial ${x.initialVersion}`,
      );
      assert(
        x.pack.quantity === quantity,
        "s2-quantity",
        `${x.pack.quantity} != ${quantity}`,
      );
      assertAdminSurcharges(
        x.pack,
        { [x.baseId]: 100, [x.sisterId]: 100 },
        { [x.baseId]: 250, [x.sisterId]: 250 },
        "s2-surcharges",
      );
      if (detached) {
        assertShares(x.base.shares, [], "s2-base-shares-alone");
        assertShares(x.sister.shares, [], "s2-sister-shares-alone");
      } else {
        assertShares(x.base.shares, [x.sisterId], "s2-base-shares");
        assertShares(x.sister.shares, [x.baseId], "s2-sister-shares");
      }
      assertShelf(
        x.base.pack.shelf,
        [shelfRow(x.packId, baseFrom, baseFrom, "in")],
        "s2-base-shelf",
        "base shelf",
      );
      assertShop(
        x.base.pack.product,
        {
          currency: "EUR",
          fromPrice: baseFrom,
          pepper: 250,
          price: basePrice,
          priceMax: baseFrom,
          priceMin: baseFrom,
          salt: 100,
          stockState: "in",
          value: quantity * 400,
        },
        "s2-base-product",
      );
      assertShelf(
        x.sister.pack.shelf,
        [shelfRow(x.packId, sisterFrom, sisterFrom, "in")],
        "s2-sister-shelf",
        "sister shelf",
      );
      assertShop(
        x.sister.pack.product,
        {
          currency: "EUR",
          fromPrice: sisterFrom,
          pepper: 250,
          price: sisterPrice,
          priceMax: sisterFrom,
          priceMin: sisterFrom,
          salt: 100,
          stockState: "in",
          value: quantity * 400,
        },
        "s2-sister-product",
      );
    }
    {
      const x = s.s3;
      const leave = outcomeOfKind(x.outcomes, "leave");
      const edit = outcomeOfKind(x.outcomes, "edit");
      if (leave) {
        assert(leave.status === 200, "s3-leave-ok", `${leave.status}`);
      }
      if (edit) {
        const ok =
          edit.status === 200 ||
          (edit.status === 409 && edit.code === "VERSION_CONFLICT") ||
          (edit.status === 422 &&
            edit.code === "PATCH_REJECTED" &&
            edit.problems.includes("PRICE_NOT_FOUND"));
        assert(ok, "s3-edit-status", `${edit.status}:${edit.code}`);
      }
      for (const outcome of x.outcomes.filter(
        (one) => one.kind === "edit",
      )) {
        const ok =
          outcome.status === 200 ||
          (outcome.status === 409 &&
            outcome.code === "VERSION_CONFLICT") ||
          (outcome.status === 422 &&
            outcome.code === "PATCH_REJECTED" &&
            outcome.problems.includes("PRICE_NOT_FOUND"));
        assert(
          ok,
          "s3-edit-outcome-status",
          `${outcome.status}:${outcome.code}`,
        );
        if (outcome.status === 422) {
          assert(
            leave?.status === 200,
            "s3-missing-price-after-leave",
            JSON.stringify(x.outcomes),
          );
        }
      }
      const editWins = x.outcomes.filter(
        (one) => one.kind === "edit" && one.status === 200,
      );
      assert(
        editWins.length <= 1,
        "s3-at-most-one-edit-winner",
        `${editWins.length}`,
      );
      if (
        x.outcomes.some(
          (one) => one.kind === "edit" && one.status === 409,
        )
      ) {
        assert(
          editWins.length === 1,
          "s3-conflict-has-winner",
          JSON.stringify(x.outcomes),
        );
      }
      const left = leave?.status === 200;
      const editWon = edit?.status === 200;
      if (edit && !editWon) {
        assert(
          left || x.outcomes.some((one) => one.status === 409),
          "s3-failed-edit-explained",
          JSON.stringify(x.outcomes),
        );
      }
      const price = editWon ? 1200 : 1000;
      const from = price + 100;
      const expectedPrices = left
        ? { [x.sisterId]: price }
        : { [x.baseId]: price, [x.sisterId]: price };
      assert(
        samePrices(x.pack.prices, expectedPrices),
        "s3-pack-prices",
        `${JSON.stringify(x.pack.prices)} != ${JSON.stringify(expectedPrices)}`,
      );
      assert(
        x.pack.version === x.initialVersion + (editWon ? 1 : 0),
        "s3-version",
        `${x.pack.version}, initial ${x.initialVersion}`,
      );
      const expectedSalt = left
        ? { [x.sisterId]: 100 }
        : { [x.baseId]: 100, [x.sisterId]: 100 };
      const expectedPepper = left
        ? { [x.sisterId]: 250 }
        : { [x.baseId]: 250, [x.sisterId]: 250 };
      assertAdminSurcharges(
        x.pack,
        expectedSalt,
        expectedPepper,
        "s3-surcharges",
      );
      if (left) {
        assertShares(x.base.shares, [], "s3-base-shares-alone");
        assertShares(x.sister.shares, [], "s3-sister-shares-alone");
        assertShelf(x.base.pack.shelf, [], "s3-base-shelf", "base shelf");
        assertHidden(x.base.pack.product, "s3-base-product");
      } else {
        assertShares(x.base.shares, [x.sisterId], "s3-base-shares");
        assertShares(x.sister.shares, [x.baseId], "s3-sister-shares");
        assertShelf(
          x.base.pack.shelf,
          [shelfRow(x.packId, from, from, "in")],
          "s3-base-shelf",
          "base shelf",
        );
        assertShop(
          x.base.pack.product,
          {
            currency: "EUR",
            fromPrice: from,
            pepper: 250,
            price,
            priceMax: from,
            priceMin: from,
            salt: 100,
            stockState: "in",
            value: 400,
          },
          "s3-base-product",
        );
      }
      assertShelf(
        x.sister.pack.shelf,
        [shelfRow(x.packId, from, from, "in")],
        "s3-sister-shelf",
        "sister shelf",
      );
      assertShop(
        x.sister.pack.product,
        {
          currency: "EUR",
          fromPrice: from,
          pepper: 250,
          price,
          priceMax: from,
          priceMin: from,
          salt: 100,
          stockState: "in",
          value: 400,
        },
        "s3-sister-product",
      );
    }
    {
      const x = s.s4;
      for (const outcome of x.outcomes) {
        assert(
          outcome.status === 200 ||
            (outcome.status === 409 &&
              outcome.code === "STORE_PRICES_SELL_PUBLISHED"),
          "s4-leave-status",
          `${outcome.kind} ${outcome.status}:${outcome.code}`,
        );
      }
      const baseLeft =
        outcomeOfKind(x.outcomes, "leave-base")?.status === 200;
      const sisterLeft =
        outcomeOfKind(x.outcomes, "leave-sister")?.status === 200;
      assert(
        !(baseLeft && sisterLeft),
        "s4-never-both-left",
        JSON.stringify(x.outcomes),
      );
      if (x.outcomes.length > 0) {
        assert(
          baseLeft || sisterLeft,
          "s4-one-leave-won",
          JSON.stringify(x.outcomes),
        );
      }
      const anyLeft = baseLeft || sisterLeft;
      const baseHas = !baseLeft;
      const sisterHas = !sisterLeft;
      const remaining = [
        ...(baseHas ? [x.baseId] : []),
        ...(sisterHas ? [x.sisterId] : []),
      ];
      const expectedPrices = Object.fromEntries(
        remaining.map((id) => [id, 1000]),
      );
      const expectedSalt = Object.fromEntries(
        remaining.map((id) => [id, 100]),
      );
      const expectedPepper = Object.fromEntries(
        remaining.map((id) => [id, 250]),
      );
      assert(
        samePrices(x.pack.prices, expectedPrices),
        "s4-pack-prices",
        `${JSON.stringify(x.pack.prices)} != ${JSON.stringify(expectedPrices)}`,
      );
      assert(
        x.pack.version === x.initialVersion,
        "s4-version",
        `${x.pack.version}, initial ${x.initialVersion}`,
      );
      assertAdminSurcharges(
        x.pack,
        expectedSalt,
        expectedPepper,
        "s4-surcharges",
      );
      if (anyLeft) {
        assertShares(x.base.shares, [], "s4-base-shares-alone");
        assertShares(x.sister.shares, [], "s4-sister-shares-alone");
      } else {
        assertShares(x.base.shares, [x.sisterId], "s4-base-shares");
        assertShares(x.sister.shares, [x.baseId], "s4-sister-shares");
      }
      for (const [name, view, has] of [
        ["base", x.base, baseHas],
        ["sister", x.sister, sisterHas],
      ] as const) {
        if (has) {
          assertShelf(
            view.pack.shelf,
            [shelfRow(x.packId, 1100, 1100, "in")],
            `s4-${name}-shelf`,
            `${name} shelf`,
          );
          assertShop(
            view.pack.product,
            {
              currency: "EUR",
              fromPrice: 1100,
              pepper: 250,
              price: 1000,
              priceMax: 1100,
              priceMin: 1100,
              salt: 100,
              stockState: "in",
              value: 400,
            },
            `s4-${name}-product`,
          );
        } else {
          assertShelf(
            view.pack.shelf,
            [],
            `s4-${name}-shelf`,
            `${name} shelf`,
          );
          assertHidden(view.pack.product, `s4-${name}-product`);
        }
      }
    }
    {
      const x = s.s5;
      const createOutcomes = x.outcomes.filter(
        (one) => one.kind === "create",
      );
      const editOutcomes = x.outcomes.filter((one) => one.kind === "edit");
      for (const outcome of createOutcomes) {
        assert(
          outcome.status === 201 ||
            (outcome.status === 409 &&
              outcome.code === "STORE_HANDLE_TAKEN"),
          "s5-create-status",
          `${outcome.status}:${outcome.code}`,
        );
      }
      for (const outcome of editOutcomes) {
        assert(
          outcome.status === 200 ||
            (outcome.status === 409 &&
              outcome.code === "VERSION_CONFLICT"),
          "s5-edit-status",
          `${outcome.status}:${outcome.code}`,
        );
      }
      const createWins = createOutcomes.filter(
        (one) => one.status === 201,
      );
      assert(
        createWins.length <= 1,
        "s5-at-most-one-create-winner",
        `${createWins.length}`,
      );
      if (createOutcomes.length > 0) {
        assert(
          createWins.length === 1,
          "s5-one-create-winner",
          JSON.stringify(x.outcomes),
        );
      }
      const editWins = editOutcomes.filter((one) => one.status === 200);
      assert(
        editWins.length <= 1,
        "s5-at-most-one-edit-winner",
        `${editWins.length}`,
      );
      if (editOutcomes.length > 0) {
        assert(
          editWins.length === 1,
          "s5-one-edit-winner",
          JSON.stringify(x.outcomes),
        );
      }
      const editWon = editWins.length === 1;
      const created = createWins.length === 1;
      if (created) {
        assert(
          x.newStoreId !== null && x.newStore !== null,
          "s5-new-store-present",
          `${x.newStoreId}`,
        );
      }
      const price = editWon ? 1400 : 1000;
      const from = price + 100;
      const storeIds = [
        x.baseId,
        x.sisterId,
        ...(x.newStoreId ? [x.newStoreId] : []),
      ].toSorted();
      const expectedPrices = Object.fromEntries(
        storeIds.map((id) => [id, price]),
      );
      const expectedSalt = Object.fromEntries(
        storeIds.map((id) => [id, 100]),
      );
      const expectedPepper = Object.fromEntries(
        storeIds.map((id) => [id, 250]),
      );
      assert(
        samePrices(x.pack.prices, expectedPrices),
        "s5-pack-prices",
        `${JSON.stringify(x.pack.prices)} != ${JSON.stringify(expectedPrices)}`,
      );
      assert(
        x.pack.version === x.initialVersion + (editWon ? 1 : 0),
        "s5-version",
        `${x.pack.version}, initial ${x.initialVersion}`,
      );
      assertAdminSurcharges(
        x.pack,
        expectedSalt,
        expectedPepper,
        "s5-surcharges",
      );
      assertShares(
        x.base.shares,
        storeIds.filter((id) => id !== x.baseId),
        "s5-base-shares",
      );
      assertShares(
        x.sister.shares,
        storeIds.filter((id) => id !== x.sisterId),
        "s5-sister-shares",
      );
      if (x.newStoreId && x.newStore) {
        assertShares(
          x.newStore.shares,
          storeIds.filter((id) => id !== x.newStoreId),
          "s5-new-shares",
        );
      }
      const views: [string, StoreView, string][] = [
        ["base", x.base, "in"],
        ["sister", x.sister, "out"],
      ];
      if (x.newStore && x.newStoreId) {
        views.push(["new", x.newStore, "in"]);
      }
      for (const [name, view, stockState] of views) {
        assertShelf(
          view.pack.shelf,
          [shelfRow(x.packId, from, from, stockState)],
          `s5-${name}-shelf`,
          `${name} shelf`,
        );
        assertShop(
          view.pack.product,
          {
            currency: "EUR",
            fromPrice: from,
            pepper: 250,
            price,
            priceMax: from,
            priceMin: from,
            salt: 100,
            stockState,
            value: 400,
          },
          `s5-${name}-product`,
        );
        assertAdminList(
          view.pack.adminList,
          { carried: true, priceMax: from, priceMin: from },
          `s5-${name}-admin-list`,
        );
      }
      assert(
        x.storeLists.base !== null &&
          x.storeLists.sister === x.storeLists.base,
        "s5-shared-list",
        JSON.stringify(x.storeLists),
      );
      if (x.newStoreId) {
        assert(
          x.storeLists.newStore === x.storeLists.base,
          "s5-new-store-shares-list",
          JSON.stringify(x.storeLists),
        );
      } else {
        assert(
          x.storeLists.newStore === null,
          "s5-no-new-store-list",
          JSON.stringify(x.storeLists),
        );
      }
      assert(
        x.priceRows.length === 3,
        "s5-price-row-count",
        `${x.priceRows.length}`,
      );
      assert(
        x.priceRows.every(
          (row) => row.priceListId === x.storeLists.base,
        ),
        "s5-price-row-lists",
        JSON.stringify(x.priceRows),
      );
      assert(
        JSON.stringify(
          x.priceRows.map((row) => row.amount).toSorted((a, b) => a - b),
        ) ===
          JSON.stringify(
            [400, 800, price].toSorted((a, b) => a - b),
          ),
        "s5-price-amounts",
        JSON.stringify(x.priceRows),
      );
      assert(
        x.surchargeRows.length === 2,
        "s5-surcharge-row-count",
        `${x.surchargeRows.length}`,
      );
      assert(
        x.surchargeRows.every(
          (row) => row.priceListId === x.storeLists.base,
        ),
        "s5-surcharge-row-lists",
        JSON.stringify(x.surchargeRows),
      );
      assert(
        JSON.stringify(
          x.surchargeRows
            .map((row) => row.amount)
            .toSorted((a, b) => a - b),
        ) === JSON.stringify([100, 250]),
        "s5-surcharge-amounts",
        JSON.stringify(x.surchargeRows),
      );
      assert(
        x.listRows.length === 1 &&
          x.listRows[0]?.priceListId === x.storeLists.base &&
          x.listRows[0]?.priceMin === from &&
          x.listRows[0]?.priceMax === from &&
          x.listRows[0]?.variantCount === 1,
        "s5-price-list-listing",
        JSON.stringify(x.listRows),
      );
    }
    {
      const x = s.s6;
      const publishOutcomes = x.outcomes.filter(
        (one) => one.kind === "publish",
      );
      const leaveOutcomes = x.outcomes.filter(
        (one) => one.kind === "leave",
      );
      for (const outcome of publishOutcomes) {
        assert(
          outcome.status === 200 ||
            (outcome.status === 409 &&
              outcome.code === "VERSION_CONFLICT"),
          "s6-publish-status",
          `${outcome.status}:${outcome.code}`,
        );
      }
      for (const outcome of leaveOutcomes) {
        assert(
          outcome.status === 200 ||
            (outcome.status === 409 &&
              outcome.code === "STORE_PRICES_SELL_PUBLISHED"),
          "s6-leave-status",
          `${outcome.status}:${outcome.code}`,
        );
      }
      const publishWon = publishOutcomes.some(
        (one) => one.status === 200,
      );
      const leaveWon = leaveOutcomes.some((one) => one.status === 200);
      const settled = x.outcomes.length > 0;
      assert(
        !(publishWon && leaveWon),
        "s6-never-both-win",
        JSON.stringify(x.outcomes),
      );
      if (settled) {
        assert(
          publishWon || leaveWon,
          "s6-one-winner",
          JSON.stringify(x.outcomes),
        );
      }
      if (publishOutcomes.length > 0 && leaveOutcomes.length > 0) {
        if (publishWon) {
          assert(
            leaveOutcomes.every(
              (one) =>
                one.status === 409 &&
                one.code === "STORE_PRICES_SELL_PUBLISHED",
            ),
            "s6-publish-wins-leave-refused",
            JSON.stringify(x.outcomes),
          );
        }
        if (leaveWon) {
          assert(
            publishOutcomes.every(
              (one) =>
                one.status === 409 &&
                one.code === "VERSION_CONFLICT",
            ),
            "s6-leave-wins-publish-refused",
            JSON.stringify(x.outcomes),
          );
        }
      }
      const published = publishWon;
      const expectedPrices = leaveWon ? {} : { [x.storeId]: 1000 };
      const expectedSalt = leaveWon ? {} : { [x.storeId]: 100 };
      const expectedPepper = leaveWon ? {} : { [x.storeId]: 250 };
      assert(
        samePrices(x.pack.prices, expectedPrices),
        "s6-pack-prices",
        `${JSON.stringify(x.pack.prices)} != ${JSON.stringify(expectedPrices)}`,
      );
      assert(
        x.pack.productStatus === (published ? "PUBLISHED" : "DRAFT"),
        "s6-product-status",
        `${x.pack.productStatus}`,
      );
      assert(
        x.pack.version === x.initialVersion + (settled ? 1 : 0),
        "s6-version",
        `${x.pack.version}, initial ${x.initialVersion}`,
      );
      assertAdminSurcharges(
        x.pack,
        expectedSalt,
        expectedPepper,
        "s6-surcharges",
      );
      assertShares(x.store.shares, [], "s6-shares");
      if (published) {
        assertShelf(
          x.store.pack.shelf,
          [shelfRow(x.packId, 1100, 1100, "in")],
          "s6-shelf",
          "shelf",
        );
        assertShop(
          x.store.pack.product,
          {
            currency: "EUR",
            fromPrice: 1100,
            pepper: 250,
            price: 1000,
            priceMax: 1100,
            priceMin: 1100,
            salt: 100,
            stockState: "in",
            value: 400,
          },
          "s6-product",
        );
      } else {
        assertShelf(x.store.pack.shelf, [], "s6-shelf", "shelf");
        assertHidden(x.store.pack.product, "s6-product");
      }
    }
  },
});
