import type { Choice } from "@anomaly/tear/mbt";

import { testDb } from "../tear/harness";
import { installStubs } from "../tear/stubs";

const { treaty } = await import("@elysia/eden");
const { inventoryRouter } = await import("@rechop/server/modules/inventories");
const { productsRouter } = await import("@rechop/server/modules/products");
const { storeRouter } = await import("@rechop/server/modules/stores");
const mbt = await import("@anomaly/tear/mbt");
const { choice, host, test } = mbt;
const assert: typeof mbt.assert = mbt.assert;
const {
  allocationDrift,
  bundleStockDrift,
  cartKeyDrift,
  levelDrift,
  listingDrift,
  priceListListingDrift,
  reservedDrift,
  surchargeDrift,
} = await import("../utils/drift");
const {
  createSessionCookie,
  createTestCategory,
  file,
  LOCALE,
  mockStripe,
  mockUtapi,
  named,
  ownStock,
  translated,
} = await import("../utils/helper");

const cumin = `${import.meta.dir}/../public/cumin.webp`;

interface Problem {
  code: string;
  ids?: string[];
}

interface Outcome {
  code: string | null;
  errorType: string | null;
  op: string;
  problems: Problem[];
  property: string | null;
  scenario: number;
  sentVersion: number | null;
  stage: number;
  status: number;
  version: number | null;
}

type RaceOp =
  | "priceEdit"
  | "surchargeEdit"
  | "priceSolo"
  | "statusDraft"
  | "surchargeDetach"
  | "detach"
  | "packPriceBase"
  | "componentPriceBase"
  | "packSoloBase"
  | "adjustStock";

type ContractOp =
  | "publishMissing"
  | "publishZero"
  | "negative"
  | "publishPriced"
  | "addStoreBMissing"
  | "addStoreBValid"
  | "sharedConflict"
  | "sharedValid"
  | "unresolved"
  | "removeStoreB";

type Act =
  | {
      op: RaceOp;
      scenario: 0;
      stage: number;
      version?: number;
    }
  | {
      op: ContractOp;
      scenario: 1;
      stage: number;
      version: number;
    };

interface VariantSlotRef {
  id: string;
  quantity: number;
}

interface RaceFixture {
  currencies: { base: string; sister: string };
  initialPepperVersion: number;
  initialSaltVersion: number;
  initialVersion: number;
  packId: string;
  pepperInventoryId: string;
  pepperProductId: string;
  pepperVariantId: string;
  saltInventoryId: string;
  saltProductId: string;
  saltVariantId: string;
  slots: { duo: VariantSlotRef; solo: VariantSlotRef };
  storeBaseId: string;
  storeSisterId: string;
  variants: { duo: string; solo: string };
}

interface ContractFixture {
  currencies: { a: string; b: string; c: string };
  initialVersion: number;
  missingCollectionId: string;
  missingInventoryId: string;
  missingSlotId: string;
  missingStoreId: string;
  missingVariantId: string;
  packId: string;
  packVariantId: string;
  pepperVariantId: string;
  saltVariantId: string;
  slotId: string;
  storeAId: string;
  storeBId: string;
  storeCId: string;
}

interface RaceTrial {
  fixture: RaceFixture;
  outcomes: Outcome[];
  scenario: 0;
}

interface ContractTrial {
  fixture: ContractFixture;
  outcomes: Outcome[];
  scenario: 1;
}

type Trial = RaceTrial | ContractTrial;

interface OptionSnap {
  prices: Record<string, number>;
  surcharges: Record<string, number>;
  variantId: string;
}

interface SlotSnap {
  id: string;
  options: OptionSnap[];
  quantity: number;
}

interface AdminVariantSnap {
  fromPrice: Record<string, number>;
  id: string;
  prices: Record<string, number>;
  slots: SlotSnap[];
  value: Record<string, number>;
}

interface PackSnap {
  id: string;
  status: string;
  variants: AdminVariantSnap[];
  version: number;
}

interface StorefrontVariantSnap {
  currency: string;
  fromPrice: number;
  id: string;
  price: number;
  slots: { options: { price: number | null; surcharge: number; variantId: string }[] }[];
  value: number | null;
}

interface StorefrontSnap {
  priceMax: number | null;
  priceMin: number | null;
  status: number;
  variants: StorefrontVariantSnap[];
}

interface StoreSnap {
  currency: string;
  id: string;
  listed: { priceMax: number | null; priceMin: number | null } | null;
  shares: string[];
  storefront: StorefrontSnap;
}

interface ComponentSnap {
  inventoryId: string;
  prices: Record<string, number>;
  productId: string;
  stock: { quantity: number; reserved: number };
  variantId: string;
  version: number;
}

interface Drifts {
  allocation: string[];
  bundleStock: string[];
  cartKey: string[];
  level: string[];
  listing: string[];
  priceList: { priceListId: string; productId: string }[];
  reserved: string[];
  surcharge: string[];
}

interface RaceSnap {
  components: { pepper: ComponentSnap; salt: ComponentSnap };
  drifts: Drifts;
  fixture: RaceFixture;
  outcomes: Outcome[];
  pack: PackSnap;
  scenario: 0;
  stores: { base: StoreSnap; sister: StoreSnap };
}

interface ContractSnap {
  drifts: Drifts;
  fixture: ContractFixture;
  outcomes: Outcome[];
  pack: PackSnap;
  scenario: 1;
  stores: { a: StoreSnap; b: StoreSnap; c: StoreSnap };
}

type Snap = RaceSnap | ContractSnap;

interface VariantModel {
  id: string;
  prices: Record<string, number>;
  slots: SlotModel[];
}

interface OptionModel {
  prices: Record<string, number>;
  surcharges: Record<string, number>;
  variantId: string;
}

interface SlotModel {
  id: string;
  options: OptionModel[];
  quantity: number;
}

interface StoreModelExpected {
  currency: string;
  id: string;
  key: string;
  shares: string[];
}

interface ComponentModelExpected {
  prices: Record<string, number>;
  stock: { quantity: number; reserved: number };
  version: number;
}

interface ExpectedState {
  components?: Record<string, ComponentModelExpected>;
  status: "DRAFT" | "PUBLISHED";
  stores: StoreModelExpected[];
  variants: VariantModel[];
  version: number;
}

const CONTRACT_OPS: ContractOp[] = [
  "publishMissing",
  "publishZero",
  "negative",
  "publishPriced",
  "addStoreBMissing",
  "addStoreBValid",
  "sharedConflict",
  "sharedValid",
  "unresolved",
  "removeStoreB",
];

const RACE_STAGES: RaceOp[][] = [
  ["priceEdit", "surchargeEdit"],
  ["priceSolo", "statusDraft"],
  ["surchargeDetach", "detach"],
  ["packPriceBase", "componentPriceBase"],
  ["packSoloBase", "adjustStock"],
];

const RACE_PACK_PATCHES = new Set<RaceOp>([
  "priceEdit",
  "surchargeEdit",
  "priceSolo",
  "statusDraft",
  "surchargeDetach",
  "packPriceBase",
  "packSoloBase",
]);

const CONTRACT_PATCHES = new Set<ContractOp>([
  "publishPriced",
  "addStoreBValid",
  "sharedValid",
  "removeStoreB",
]);

const UNRESOLVED_CODES = [
  "BUNDLE_COLLECTION_NOT_FOUND",
  "BUNDLE_COMPONENT_NOT_FOUND",
  "BUNDLE_OPTION_DUPLICATE",
  "BUNDLE_SLOT_NOT_FOUND",
  "PRODUCT_VARIANT_NOT_FOUND",
  "STOCK_NOT_FOUND",
  "STORE_NOT_FOUND",
];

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
  let rest = seed;
  let suffix = "";
  for (let index = 0; index < 12; index += 1) {
    suffix += alphabet[Number(((rest % 26n) + 26n) % 26n)];
    rest /= 26n;
  }
  return suffix;
};

const scenarioOf = (seed: bigint): 0 | 1 =>
  Number(((seed % 2n) + 2n) % 2n) as 0 | 1;

const amounts = (pairs: [string, number][]) =>
  pairs.map(([storeId, amount]) => ({ storeId, amount }));

const recordMap = (value: unknown): Record<string, number> => {
  const out: Record<string, number> = {};
  if (value && typeof value === "object") {
    for (const [key, amount] of Object.entries(
      value as Record<string, unknown>,
    )) {
      if (typeof amount === "number") {
        out[key] = amount;
      }
    }
  }
  return out;
};

const errorFields = (error: unknown): Record<string, unknown> => {
  if (!error || typeof error !== "object") {
    return {};
  }
  const wrapped = error as { value?: unknown };
  const value = "value" in wrapped ? wrapped.value : error;
  return value && typeof value === "object"
    ? (value as Record<string, unknown>)
    : {};
};

const problemsOf = (error: unknown): Problem[] => {
  const value = errorFields(error);
  const details = value.details as { problems?: unknown } | undefined;
  if (!Array.isArray(details?.problems)) {
    return [];
  }
  return details.problems.map((problem) => {
    const row = problem as { code?: unknown; ids?: unknown };
    const ids = Array.isArray(row.ids)
      ? row.ids.filter((id): id is string => typeof id === "string")
      : undefined;
    return {
      code: typeof row.code === "string" ? row.code : "UNKNOWN",
      ...(ids ? { ids } : {}),
    };
  });
};

const versionOf = (data: unknown, error: unknown): number | null => {
  const value = errorFields(error);
  if (typeof value.version === "number") {
    return value.version;
  }
  const body = data as { version?: unknown } | null | undefined;
  return typeof body?.version === "number" ? body.version : null;
};

const outcomeOf = (
  action: Act,
  result: { data: unknown; error: unknown; status: number },
): Outcome => {
  const value = errorFields(result.error);
  return {
    scenario: action.scenario,
    op: action.op,
    stage: action.stage,
    status: result.status,
    code: typeof value.code === "string" ? value.code : null,
    version: versionOf(result.data, result.error),
    sentVersion: action.version ?? null,
    errorType: typeof value.type === "string" ? value.type : null,
    property: typeof value.property === "string" ? value.property : null,
    problems: problemsOf(result.error),
  };
};

const recordOutcome = (
  trial: { outcomes: Outcome[] },
  action: Act,
  result: { data: unknown; error: unknown; status: number },
): Outcome => {
  const outcome = outcomeOf(action, result);
  trial.outcomes.push(outcome);
  return { ...outcome };
};

async function ready() {
  await mockStripe();
  await mockUtapi();
  const headers = { cookie: await createSessionCookie(testDb) };
  return {
    adminInventories: treaty(inventoryRouter, { headers }),
    adminProducts: treaty(productsRouter, { headers }),
    adminStores: treaty(storeRouter, { headers }),
    anyoneStores: treaty(storeRouter),
  };
}

type Ready = Awaited<ReturnType<typeof ready>>;

let readyPromise: ReturnType<typeof ready> | undefined;
const ensureReady = () => {
  readyPromise ??= ready();
  return readyPromise;
};

const createStoreFixture = async (
  c: Ready,
  suffix: string,
  label: string,
  body: {
    currency: "EUR" | "GBP";
    prices?: { shareWith: string };
  },
) => {
  const handle = `shop-${suffix}-${label}`;
  const { data, error, status } = await c.adminStores.stores.post({
    name: `Shop ${suffix} ${label}`,
    handle,
    locales: [LOCALE],
    defaultLocale: LOCALE,
    currency: body.currency,
    ...(body.prices ? { prices: body.prices } : {}),
  });
  if (error || !data) {
    throw new Error(`store create failed: ${status} ${JSON.stringify(error)}`);
  }
  return data;
};

const createSpiceFixture = async (
  c: Ready,
  suffix: string,
  label: string,
  prices: ReturnType<typeof amounts>,
  stock: number,
) => {
  const category = await createTestCategory({
    testDb,
    name: `category ${suffix} ${label}`,
  });
  const { data, error, status } = await c.adminProducts.products.post({
    translations: translated(`spice ${suffix} ${label}`),
    status: "PUBLISHED",
    categoryId: category.id,
    images: [{ position: 0, file: file(cumin) }],
    ...ownStock([
      {
        prices,
        inventory: { quantity: stock },
        attributeValueIds: [],
      },
    ]),
  });
  if (error || !data) {
    throw new Error(`spice create failed: ${status} ${JSON.stringify(error)}`);
  }
  if (data.kind !== "SINGLE") {
    throw new Error("expected a single product");
  }
  const variant = data.variants[0];
  const inventory = data.inventories[0];
  if (!(variant && inventory)) {
    throw new Error("spice fixture is incomplete");
  }
  return {
    productId: data.id,
    variantId: variant.id,
    inventoryId: inventory.id,
    version: data.version,
  };
};

const openRace = async (
  c: Ready,
  suffix: string,
): Promise<RaceTrial> => {
  const base = await createStoreFixture(c, suffix, "base", {
    currency: "EUR",
  });
  const sister = await createStoreFixture(c, suffix, "sister", {
    currency: "EUR",
    prices: { shareWith: base.id },
  });
  const [salt, pepper] = await Promise.all([
    createSpiceFixture(
      c,
      suffix,
      "salt",
      amounts([[base.id, 400]]),
      10,
    ),
    createSpiceFixture(
      c,
      suffix,
      "pepper",
      amounts([[base.id, 800]]),
      10,
    ),
  ]);
  const { data: pack, error, status } = await c.adminProducts.products.post({
    kind: "BUNDLE",
    translations: translated(`pack ${suffix} race`),
    status: "PUBLISHED",
    images: [{ position: 0, file: file(cumin) }],
    variants: [
      {
        prices: amounts([[base.id, 1000]]),
        names: named("duo"),
        slots: [
          {
            quantity: 2,
            options: [
              {
                variantId: salt.variantId,
                surcharges: amounts([[base.id, 100]]),
              },
              {
                variantId: pepper.variantId,
                surcharges: amounts([[base.id, 200]]),
              },
            ],
          },
        ],
      },
      {
        prices: amounts([[base.id, 700]]),
        names: named("solo"),
        slots: [
          {
            quantity: 1,
            options: [
              {
                variantId: salt.variantId,
                surcharges: amounts([[base.id, 100]]),
              },
              {
                variantId: pepper.variantId,
                surcharges: amounts([[base.id, 200]]),
              },
            ],
          },
        ],
      },
    ],
  });
  if (error || !pack) {
    throw new Error(`pack create failed: ${status} ${JSON.stringify(error)}`);
  }
  if (pack.kind !== "BUNDLE") {
    throw new Error("expected a bundle");
  }
  const duo = pack.variants.find(
    (variant) => variant.names[LOCALE] === "duo",
  );
  const solo = pack.variants.find(
    (variant) => variant.names[LOCALE] === "solo",
  );
  const duoSlot = duo?.slots[0];
  const soloSlot = solo?.slots[0];
  if (!(duo && solo && duoSlot && soloSlot)) {
    throw new Error("race pack fixture is incomplete");
  }
  return {
    scenario: 0,
    fixture: {
      packId: pack.id,
      storeBaseId: base.id,
      storeSisterId: sister.id,
      currencies: { base: base.currency, sister: sister.currency },
      variants: { duo: duo.id, solo: solo.id },
      slots: {
        duo: { id: duoSlot.id, quantity: duoSlot.quantity },
        solo: { id: soloSlot.id, quantity: soloSlot.quantity },
      },
      saltProductId: salt.productId,
      saltVariantId: salt.variantId,
      saltInventoryId: salt.inventoryId,
      pepperProductId: pepper.productId,
      pepperVariantId: pepper.variantId,
      pepperInventoryId: pepper.inventoryId,
      initialVersion: pack.version,
      initialSaltVersion: salt.version,
      initialPepperVersion: pepper.version,
    },
    outcomes: [],
  };
};

const openContract = async (
  c: Ready,
  suffix: string,
): Promise<ContractTrial> => {
  const a = await createStoreFixture(c, suffix, "a", { currency: "EUR" });
  const cStore = await createStoreFixture(c, suffix, "c", {
    currency: "EUR",
    prices: { shareWith: a.id },
  });
  const b = await createStoreFixture(c, suffix, "b", { currency: "GBP" });
  const [salt, pepper] = await Promise.all([
    createSpiceFixture(c, suffix, "salt", amounts([[a.id, 400]]), 10),
    createSpiceFixture(c, suffix, "pepper", amounts([[a.id, 800]]), 10),
  ]);
  const { data: pack, error, status } = await c.adminProducts.products.post({
    kind: "BUNDLE",
    translations: translated(`pack ${suffix} contract`),
    status: "DRAFT",
    images: [{ position: 0, file: file(cumin) }],
    variants: [
      {
        prices: [],
        names: named("box"),
        slots: [
          {
            quantity: 2,
            options: [{ variantId: salt.variantId }, { variantId: pepper.variantId }],
          },
        ],
      },
    ],
  });
  if (error || !pack) {
    throw new Error(`pack create failed: ${status} ${JSON.stringify(error)}`);
  }
  if (pack.kind !== "BUNDLE") {
    throw new Error("expected a bundle");
  }
  const variant = pack.variants[0];
  const slot = variant?.slots[0];
  if (!(variant && slot)) {
    throw new Error("contract pack fixture is incomplete");
  }
  return {
    scenario: 1,
    fixture: {
      packId: pack.id,
      packVariantId: variant.id,
      slotId: slot.id,
      storeAId: a.id,
      storeBId: b.id,
      storeCId: cStore.id,
      currencies: { a: a.currency, b: b.currency, c: cStore.currency },
      saltVariantId: salt.variantId,
      pepperVariantId: pepper.variantId,
      missingStoreId: crypto.randomUUID(),
      missingVariantId: crypto.randomUUID(),
      missingCollectionId: crypto.randomUUID(),
      missingInventoryId: crypto.randomUUID(),
      missingSlotId: crypto.randomUUID(),
      initialVersion: pack.version,
    },
    outcomes: [],
  };
};

const raceSlots = (
  trial: RaceTrial,
  which: "duo" | "solo",
  saltAmount: number,
  pepperAmount: number,
) => {
  const f = trial.fixture;
  return [
    {
      id: f.slots[which].id,
      quantity: f.slots[which].quantity,
      options: [
        {
          variantId: f.saltVariantId,
          surcharges: amounts([
            [f.storeBaseId, saltAmount],
            [f.storeSisterId, saltAmount],
          ]),
        },
        {
          variantId: f.pepperVariantId,
          surcharges: amounts([
            [f.storeBaseId, pepperAmount],
            [f.storeSisterId, pepperAmount],
          ]),
        },
      ],
    },
  ];
};

const actRace = async (
  trial: RaceTrial,
  a: Act,
  c: Ready,
): Promise<Outcome> => {
  const f = trial.fixture;
  const version = a.version as number;
  if (
    a.op === "priceEdit" ||
    a.op === "priceSolo" ||
    a.op === "packPriceBase" ||
    a.op === "packSoloBase"
  ) {
    const variantId =
      a.op === "priceSolo" || a.op === "packSoloBase"
        ? f.variants.solo
        : f.variants.duo;
    const amount =
      a.op === "priceEdit"
        ? 1100
        : a.op === "priceSolo"
          ? 750
          : a.op === "packPriceBase"
            ? 1250
            : 775;
    const result = await c.adminProducts
      .products({ id: f.packId })
      .patch(
        {
          variants: {
            update: [
              {
                id: variantId,
                prices: { update: amounts([[f.storeBaseId, amount]]) },
              },
            ],
          },
        },
        { headers: { "x-version": version } },
      );
    return recordOutcome(trial, a, result);
  }
  if (a.op === "surchargeEdit" || a.op === "surchargeDetach") {
    const [saltAmount, pepperAmount] =
      a.op === "surchargeEdit" ? [150, 250] : [175, 275];
    const result = await c.adminProducts
      .products({ id: f.packId })
      .patch(
        {
          variants: {
            update: [
              {
                id: f.variants.duo,
                slots: raceSlots(trial, "duo", saltAmount, pepperAmount),
              },
              {
                id: f.variants.solo,
                slots: raceSlots(trial, "solo", saltAmount, pepperAmount),
              },
            ],
          },
        },
        { headers: { "x-version": version } },
      );
    return recordOutcome(trial, a, result);
  }
  if (a.op === "statusDraft") {
    const result = await c.adminProducts
      .products({ id: f.packId })
      .patch({ status: "DRAFT" }, { headers: { "x-version": version } });
    return recordOutcome(trial, a, result);
  }
  if (a.op === "detach") {
    const result = await c.adminStores
      .stores({ storeId: f.storeSisterId })
      .patch({ prices: { copyFrom: f.storeSisterId } });
    return recordOutcome(trial, a, result);
  }
  if (a.op === "componentPriceBase") {
    const result = await c.adminProducts
      .products({ id: f.saltProductId })
      .patch(
        {
          variants: {
            update: [
              {
                id: f.saltVariantId,
                prices: { update: amounts([[f.storeBaseId, 450]]) },
              },
            ],
          },
        },
        { headers: { "x-version": version } },
      );
    return recordOutcome(trial, a, result);
  }
  const result = await c.adminInventories
    .inventories({ id: f.saltInventoryId })
    .patch({ adjust: -1 });
  return recordOutcome(trial, a, result);
};

const contractSlots = (
  f: ContractFixture,
  salt: [string, number][],
  pepper: [string, number][],
) => [
  {
    id: f.slotId,
    quantity: 2,
    options: [
      { variantId: f.saltVariantId, surcharges: amounts(salt) },
      { variantId: f.pepperVariantId, surcharges: amounts(pepper) },
    ],
  },
];

const actContract = async (
  trial: ContractTrial,
  a: Act,
  c: Ready,
): Promise<Outcome> => {
  const f = trial.fixture;
  const version = a.version as number;
  const headers = { "x-version": version };
  if (a.op === "publishMissing") {
    const result = await c.adminProducts
      .products({ id: f.packId })
      .patch({ status: "PUBLISHED" }, { headers });
    return recordOutcome(trial, a, result);
  }
  if (a.op === "publishZero") {
    const result = await c.adminProducts
      .products({ id: f.packId })
      .patch(
        {
          status: "PUBLISHED",
          variants: {
            update: [
              {
                id: f.packVariantId,
                prices: { create: amounts([[f.storeAId, 0]]) },
              },
            ],
          },
        },
        { headers },
      );
    return recordOutcome(trial, a, result);
  }
  if (a.op === "negative") {
    const result = await c.adminProducts
      .products({ id: f.packId })
      .patch(
        {
          variants: {
            update: [
              {
                id: f.packVariantId,
                prices: { create: amounts([[f.storeAId, -1]]) },
              },
            ],
          },
        },
        { headers },
      );
    return recordOutcome(trial, a, result);
  }
  if (a.op === "publishPriced") {
    const result = await c.adminProducts
      .products({ id: f.packId })
      .patch(
        {
          status: "PUBLISHED",
          variants: {
            update: [
              {
                id: f.packVariantId,
                prices: { create: amounts([[f.storeAId, 1000]]) },
                slots: contractSlots(
                  f,
                  [[f.storeAId, 100]],
                  [[f.storeAId, 200]],
                ),
              },
            ],
          },
        },
        { headers },
      );
    return recordOutcome(trial, a, result);
  }
  if (a.op === "addStoreBMissing") {
    const result = await c.adminProducts
      .products({ id: f.packId })
      .patch(
        {
          variants: {
            update: [
              {
                id: f.packVariantId,
                prices: { create: amounts([[f.storeBId, 900]]) },
              },
            ],
          },
        },
        { headers },
      );
    return recordOutcome(trial, a, result);
  }
  if (a.op === "addStoreBValid") {
    const result = await c.adminProducts
      .products({ id: f.packId })
      .patch(
        {
          variants: {
            update: [
              {
                id: f.packVariantId,
                prices: { create: amounts([[f.storeBId, 900]]) },
                slots: contractSlots(
                  f,
                  [
                    [f.storeAId, 100],
                    [f.storeCId, 100],
                    [f.storeBId, 50],
                  ],
                  [
                    [f.storeAId, 200],
                    [f.storeCId, 200],
                    [f.storeBId, 150],
                  ],
                ),
              },
            ],
          },
        },
        { headers },
      );
    return recordOutcome(trial, a, result);
  }
  if (a.op === "sharedConflict") {
    const result = await c.adminProducts
      .products({ id: f.packId })
      .patch(
        {
          variants: {
            update: [
              {
                id: f.packVariantId,
                slots: contractSlots(
                  f,
                  [
                    [f.storeAId, 300],
                    [f.storeCId, 400],
                    [f.storeBId, 300],
                  ],
                  [
                    [f.storeAId, 350],
                    [f.storeCId, 350],
                    [f.storeBId, 350],
                  ],
                ),
              },
            ],
          },
        },
        { headers },
      );
    return recordOutcome(trial, a, result);
  }
  if (a.op === "sharedValid") {
    const result = await c.adminProducts
      .products({ id: f.packId })
      .patch(
        {
          variants: {
            update: [
              {
                id: f.packVariantId,
                slots: contractSlots(
                  f,
                  [
                    [f.storeAId, 300],
                    [f.storeCId, 300],
                    [f.storeBId, 300],
                  ],
                  [
                    [f.storeAId, 350],
                    [f.storeCId, 350],
                    [f.storeBId, 350],
                  ],
                ),
              },
            ],
          },
        },
        { headers },
      );
    return recordOutcome(trial, a, result);
  }
  if (a.op === "unresolved") {
    const result = await c.adminProducts
      .products({ id: f.packId })
      .patch(
        {
          variants: {
            update: [
              {
                id: f.packVariantId,
                prices: { create: amounts([[f.missingStoreId, 500]]) },
                slots: [
                  {
                    id: f.slotId,
                    quantity: 2,
                    options: [
                      { variantId: f.missingVariantId },
                      { variantId: f.missingVariantId },
                      { collectionId: f.missingCollectionId },
                      { inventoryId: f.missingInventoryId },
                    ],
                  },
                  {
                    id: f.missingSlotId,
                    quantity: 1,
                    options: [{ variantId: f.saltVariantId }],
                  },
                ],
              },
              {
                id: f.missingVariantId,
                prices: { update: amounts([[f.storeAId, 1]]) },
              },
            ],
          },
        },
        { headers },
      );
    return recordOutcome(trial, a, result);
  }
  const result = await c.adminProducts
    .products({ id: f.packId })
    .patch(
      {
        variants: {
          update: [
            {
              id: f.packVariantId,
              prices: { delete: [f.storeBId] },
            },
          ],
        },
      },
      { headers },
    );
  return recordOutcome(trial, a, result);
};

const normalizePack = (raw: unknown): PackSnap => {
  const pack = raw as {
    id?: string;
    status?: string;
    version?: number;
    variants?: {
      id?: string;
      prices?: unknown;
      fromPrice?: unknown;
      value?: unknown;
      slots?: {
        id?: string;
        quantity?: number;
        options?: {
          variantId?: unknown;
          prices?: unknown;
          surcharges?: unknown;
        }[];
      }[];
    }[];
  };
  return {
    id: pack.id ?? "",
    status: pack.status ?? "MISSING",
    version: pack.version ?? -1,
    variants: (pack.variants ?? [])
      .map((variant) => ({
        id: variant.id ?? "",
        prices: recordMap(variant.prices),
        fromPrice: recordMap(variant.fromPrice),
        value: recordMap(variant.value),
        slots: (variant.slots ?? [])
          .map((slot) => ({
            id: slot.id ?? "",
            quantity: slot.quantity ?? -1,
            options: (slot.options ?? [])
              .map((option) => ({
                variantId:
                  typeof option.variantId === "string"
                    ? option.variantId
                    : "",
                prices: recordMap(option.prices),
                surcharges: recordMap(option.surcharges),
              }))
              .sort((a, b) => a.variantId.localeCompare(b.variantId)),
          }))
          .sort((a, b) => a.id.localeCompare(b.id)),
      }))
      .sort((a, b) => a.id.localeCompare(b.id)),
  };
};

const normalizeStorefront = (
  status: number,
  raw: unknown,
): StorefrontSnap => {
  if (status !== 200 || !raw || typeof raw !== "object") {
    return { status, priceMin: null, priceMax: null, variants: [] };
  }
  const body = raw as {
    priceMin?: number | null;
    priceMax?: number | null;
    variants?: {
      id?: string;
      price?: number;
      currency?: string;
      fromPrice?: number;
      value?: number | null;
      slots?: {
        options?: {
          variantId?: unknown;
          price?: unknown;
          surcharge?: unknown;
        }[];
      }[];
    }[];
  };
  return {
    status,
    priceMin: body.priceMin ?? null,
    priceMax: body.priceMax ?? null,
    variants: (body.variants ?? [])
      .map((variant) => ({
        id: variant.id ?? "",
        price: variant.price ?? -1,
        currency: variant.currency ?? "",
        fromPrice: variant.fromPrice ?? -1,
        value: variant.value ?? null,
        slots: (variant.slots ?? []).map((slot) => ({
          options: (slot.options ?? [])
            .map((option) => ({
              variantId:
                typeof option.variantId === "string" ? option.variantId : "",
              price: typeof option.price === "number" ? option.price : null,
              surcharge:
                typeof option.surcharge === "number" ? option.surcharge : -1,
            }))
            .sort((a, b) => a.variantId.localeCompare(b.variantId)),
        })),
      }))
      .sort((a, b) => a.id.localeCompare(b.id)),
  };
};

const observeDrifts = async (): Promise<Drifts> => {
  const [
    listing,
    priceList,
    cartKey,
    bundleStock,
    level,
    reserved,
    allocation,
    surcharge,
  ] = await Promise.all([
    listingDrift(testDb),
    priceListListingDrift(testDb),
    cartKeyDrift(testDb),
    bundleStockDrift(testDb),
    levelDrift(testDb),
    reservedDrift(testDb),
    allocationDrift(testDb),
    surchargeDrift(testDb),
  ]);
  return {
    listing,
    priceList,
    cartKey,
    bundleStock,
    level,
    reserved,
    allocation,
    surcharge,
  };
};

const observeStore = async (
  c: Ready,
  storeId: string,
  packId: string,
): Promise<StoreSnap> => {
  const [storeRes, frontRes, listRes] = await Promise.all([
    c.adminStores.stores({ storeId }).get(),
    c.anyoneStores
      .stores({ storeId })
      .products({ id: packId })
      .get({ query: { locale: LOCALE } }),
    c.anyoneStores
      .stores({ storeId })
      .products.get({ query: { locale: LOCALE, kind: "BUNDLE" } }),
  ]);
  if (storeRes.error || !storeRes.data) {
    throw new Error(
      `store read failed: ${JSON.stringify(storeRes.error)}`,
    );
  }
  if (listRes.error || !listRes.data) {
    throw new Error(`list read failed: ${JSON.stringify(listRes.error)}`);
  }
  const store = storeRes.data as unknown as {
    currency?: string;
    sharesPricesWith?: string[];
  };
  const row = listRes.data.find((item) => item.id === packId);
  return {
    id: storeId,
    shares: [...new Set(store.sharesPricesWith ?? [])].sort(),
    currency: store.currency ?? "",
    storefront: normalizeStorefront(frontRes.status, frontRes.data),
    listed: row
      ? { priceMin: row.priceMin ?? null, priceMax: row.priceMax ?? null }
      : null,
  };
};

const observeComponent = async (
  c: Ready,
  productId: string,
  variantId: string,
  inventoryId: string,
): Promise<ComponentSnap> => {
  const [productRes, inventoryRes] = await Promise.all([
    c.adminProducts
      .products({ id: productId })
      .get({ query: { locale: LOCALE } }),
    c.adminInventories.inventories({ id: inventoryId }).get(),
  ]);
  if (productRes.error || !productRes.data) {
    throw new Error(
      `component read failed: ${JSON.stringify(productRes.error)}`,
    );
  }
  if (inventoryRes.error || !inventoryRes.data) {
    throw new Error(
      `inventory read failed: ${JSON.stringify(inventoryRes.error)}`,
    );
  }
  const product = productRes.data as unknown as {
    version?: number;
    variants?: { id?: string; prices?: unknown }[];
  };
  const variant = product.variants?.find((one) => one.id === variantId);
  const inventory = inventoryRes.data as unknown as {
    quantity?: number;
    reserved?: number;
  };
  return {
    productId,
    variantId,
    inventoryId,
    version: product.version ?? -1,
    prices: recordMap(variant?.prices),
    stock: {
      quantity: inventory.quantity ?? -1,
      reserved: inventory.reserved ?? -1,
    },
  };
};

const observeRace = async (trial: RaceTrial, c: Ready): Promise<RaceSnap> => {
  const f = trial.fixture;
  const [
    packRes,
    salt,
    pepper,
    base,
    sister,
    drifts,
  ] = await Promise.all([
    c.adminProducts
      .products({ id: f.packId })
      .get({ query: { locale: LOCALE } }),
    observeComponent(c, f.saltProductId, f.saltVariantId, f.saltInventoryId),
    observeComponent(
      c,
      f.pepperProductId,
      f.pepperVariantId,
      f.pepperInventoryId,
    ),
    observeStore(c, f.storeBaseId, f.packId),
    observeStore(c, f.storeSisterId, f.packId),
    observeDrifts(),
  ]);
  if (packRes.error || !packRes.data) {
    throw new Error(`pack read failed: ${JSON.stringify(packRes.error)}`);
  }
  return {
    scenario: 0,
    fixture: f,
    pack: normalizePack(packRes.data),
    stores: { base, sister },
    components: { salt, pepper },
    outcomes: trial.outcomes.map((outcome) => ({ ...outcome })),
    drifts,
  };
};

const observeContract = async (
  trial: ContractTrial,
  c: Ready,
): Promise<ContractSnap> => {
  const f = trial.fixture;
  const [packRes, a, b, cStore, drifts] = await Promise.all([
    c.adminProducts
      .products({ id: f.packId })
      .get({ query: { locale: LOCALE } }),
    observeStore(c, f.storeAId, f.packId),
    observeStore(c, f.storeBId, f.packId),
    observeStore(c, f.storeCId, f.packId),
    observeDrifts(),
  ]);
  if (packRes.error || !packRes.data) {
    throw new Error(`pack read failed: ${JSON.stringify(packRes.error)}`);
  }
  return {
    scenario: 1,
    fixture: f,
    pack: normalizePack(packRes.data),
    stores: { a, b, c: cStore },
    outcomes: trial.outcomes.map((outcome) => ({ ...outcome })),
    drifts,
  };
};

const shop = host<Trial, Act, Outcome, Snap>({
  open: async (ctx) => {
    installStubs();
    const c = await ensureReady();
    const sequence = trialSequence;
    trialSequence += 1;
    const suffix = `${suffixOf(ctx.seed)}${lettersOf(sequence)}`;
    if (scenarioOf(ctx.seed) === 0) {
      return await openRace(c, suffix);
    }
    return await openContract(c, suffix);
  },
  act: async (trial, a) => {
    const c = await ensureReady();
    if (a.scenario === 0) {
      return await actRace(trial as RaceTrial, a, c);
    }
    return await actContract(trial as ContractTrial, a, c);
  },
  observe: async (trial) => {
    const c = await ensureReady();
    if (trial.scenario === 0) {
      return await observeRace(trial, c);
    }
    return await observeContract(trial, c);
  },
  close: () => {},
});

const canon = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map(canon);
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, item]) => [key, canon(item)]),
    );
  }
  return value;
};

const same = (left: unknown, right: unknown) =>
  JSON.stringify(canon(left)) === JSON.stringify(canon(right));

const costing = (map: Record<string, number>) =>
  Object.values(map).some((amount) => amount > 0) ? { ...map } : {};

const expectedAdminVariant = (variant: VariantModel): AdminVariantSnap => {
  const fromPrice: Record<string, number> = {};
  const value: Record<string, number> = {};
  for (const storeId of Object.keys(variant.prices)) {
    const price = variant.prices[storeId] as number;
    let surcharges = 0;
    let valueSum = 0;
    let priced = true;
    for (const slot of variant.slots) {
      const least = Math.min(
        ...slot.options.map((option) => option.surcharges[storeId] ?? 0),
      );
      surcharges += slot.quantity * least;
      const costs = slot.options.flatMap((option) => {
        const amount = option.prices[storeId];
        return typeof amount === "number" ? [amount] : [];
      });
      if (costs.length) {
        valueSum += slot.quantity * Math.min(...costs);
      } else {
        priced = false;
      }
    }
    fromPrice[storeId] = price + surcharges;
    if (priced) {
      value[storeId] = valueSum;
    }
  }
  return {
    id: variant.id,
    prices: { ...variant.prices },
    fromPrice,
    value,
    slots: variant.slots
      .map((slot) => ({
        id: slot.id,
        quantity: slot.quantity,
        options: slot.options
          .map((option) => ({
            variantId: option.variantId,
            prices: { ...option.prices },
            surcharges: costing(option.surcharges),
          }))
          .sort((left, right) => left.variantId.localeCompare(right.variantId)),
      }))
      .sort((left, right) => left.id.localeCompare(right.id)),
  };
};

const assertPackAndStores = (
  observedPack: PackSnap,
  expected: ExpectedState,
  observedStores: Record<string, StoreSnap>,
  label: string,
) => {
  const admin = expected.variants
    .map(expectedAdminVariant)
    .sort((left, right) => left.id.localeCompare(right.id));
  const adminById = new Map(admin.map((variant) => [variant.id, variant]));
  assert(
    observedPack.version === expected.version,
    `${label}-pack-version`,
    `version ${observedPack.version}, expected ${expected.version}`,
  );
  assert(
    observedPack.status === expected.status,
    `${label}-pack-status`,
    `status ${observedPack.status}, expected ${expected.status}`,
  );
  assert(
    same(observedPack.variants, admin),
    `${label}-pack-variants-exact`,
    JSON.stringify({ observed: observedPack.variants, expected: admin }),
  );
  for (const store of expected.stores) {
    const observed = observedStores[store.key];
    assert(
      observed !== undefined,
      `${label}-${store.key}-store-present`,
      "store snapshot missing",
    );
    if (!observed) {
      continue;
    }
    assert(
      observed.id === store.id,
      `${label}-${store.key}-store-id`,
      `id ${observed.id}, expected ${store.id}`,
    );
    assert(
      same(observed.shares, [...store.shares].sort()),
      `${label}-${store.key}-shares`,
      `shares ${JSON.stringify(observed.shares)}, expected ${JSON.stringify(store.shares.toSorted())}`,
    );
    assert(
      observed.currency === store.currency,
      `${label}-${store.key}-currency`,
      `currency ${observed.currency}, expected ${store.currency}`,
    );
    const visible =
      expected.status === "PUBLISHED"
        ? expected.variants
            .filter((variant) => variant.prices[store.id] !== undefined)
            .map((variant) => adminById.get(variant.id) as AdminVariantSnap)
            .sort((left, right) => left.id.localeCompare(right.id))
        : [];
    if (!visible.length) {
      assert(
        observed.storefront.status === 404,
        `${label}-${store.key}-storefront-absent`,
        `status ${observed.storefront.status}, expected 404`,
      );
      assert(
        observed.storefront.priceMin === null &&
          observed.storefront.priceMax === null,
        `${label}-${store.key}-storefront-no-prices`,
        `prices ${observed.storefront.priceMin}/${observed.storefront.priceMax}`,
      );
      assert(
        observed.storefront.variants.length === 0,
        `${label}-${store.key}-storefront-no-variants`,
        JSON.stringify(observed.storefront.variants),
      );
      assert(
        observed.listed === null,
        `${label}-${store.key}-listed-absent`,
        JSON.stringify(observed.listed),
      );
      continue;
    }
    const priceMin = Math.min(
      ...visible.map((variant) => variant.fromPrice[store.id] as number),
    );
    const priceMax = Math.max(
      ...visible.map((variant) => variant.fromPrice[store.id] as number),
    );
    assert(
      observed.storefront.status === 200,
      `${label}-${store.key}-storefront-present`,
      `status ${observed.storefront.status}, expected 200`,
    );
    assert(
      observed.storefront.priceMin === priceMin &&
        observed.storefront.priceMax === priceMax,
      `${label}-${store.key}-storefront-prices`,
      `prices ${observed.storefront.priceMin}/${observed.storefront.priceMax}, expected ${priceMin}/${priceMax}`,
    );
    assert(
      same(observed.listed, { priceMin, priceMax }),
      `${label}-${store.key}-listed-exact`,
      `listed ${JSON.stringify(observed.listed)}, expected ${JSON.stringify({ priceMin, priceMax })}`,
    );
    const expectedVariants = expected.variants
      .filter((variant) => variant.prices[store.id] !== undefined)
      .map((variant) => {
        const held = adminById.get(variant.id) as AdminVariantSnap;
        return {
          id: variant.id,
          price: variant.prices[store.id] as number,
          currency: store.currency,
          fromPrice: held.fromPrice[store.id] as number,
          value: held.value[store.id] ?? null,
          slots: held.slots.map((slot) => ({
            options: slot.options
              .map((option) => ({
                variantId: option.variantId,
                price: option.prices[store.id] ?? null,
                surcharge: option.surcharges[store.id] ?? 0,
              }))
              .sort((left, right) =>
                left.variantId.localeCompare(right.variantId),
              ),
          })),
        };
      })
      .sort((left, right) => left.id.localeCompare(right.id));
    assert(
      same(observed.storefront.variants, expectedVariants),
      `${label}-${store.key}-storefront-variants-exact`,
      JSON.stringify({
        observed: observed.storefront.variants,
        expected: expectedVariants,
      }),
    );
  }
};

const assertDrifts = (drifts: Drifts) => {
  assert(
    drifts.listing.length === 0,
    "drift-listing-empty",
    JSON.stringify(drifts.listing),
  );
  assert(
    drifts.priceList.length === 0,
    "drift-price-list-empty",
    JSON.stringify(drifts.priceList),
  );
  assert(
    drifts.cartKey.length === 0,
    "drift-cart-key-empty",
    JSON.stringify(drifts.cartKey),
  );
  assert(
    drifts.bundleStock.length === 0,
    "drift-bundle-stock-empty",
    JSON.stringify(drifts.bundleStock),
  );
  assert(
    drifts.level.length === 0,
    "drift-level-empty",
    JSON.stringify(drifts.level),
  );
  assert(
    drifts.reserved.length === 0,
    "drift-reserved-empty",
    JSON.stringify(drifts.reserved),
  );
  assert(
    drifts.allocation.length === 0,
    "drift-allocation-empty",
    JSON.stringify(drifts.allocation),
  );
  assert(
    drifts.surcharge.length === 0,
    "drift-surcharge-empty",
    JSON.stringify(drifts.surcharge),
  );
};

const raceExpected = (s: RaceSnap): ExpectedState => {
  const f = s.fixture;
  const ok = new Set(
    s.outcomes.filter((outcome) => outcome.status === 200).map(({ op }) => op),
  );
  const base = f.storeBaseId;
  const sister = f.storeSisterId;
  let status: "DRAFT" | "PUBLISHED" = "PUBLISHED";
  let duoPrices = { [base]: 1000, [sister]: 1000 };
  let soloPrices = { [base]: 700, [sister]: 700 };
  let saltPrices = { [base]: 400, [sister]: 400 };
  const pepperPrices = { [base]: 800, [sister]: 800 };
  const initialSalt = { [base]: 100, [sister]: 100 };
  const initialPepper = { [base]: 200, [sister]: 200 };
  let duoSalt = { ...initialSalt };
  let duoPepper = { ...initialPepper };
  let soloSalt = { ...initialSalt };
  let soloPepper = { ...initialPepper };
  let sharesBase = [sister];
  let sharesSister = [base];
  if (ok.has("priceEdit")) {
    duoPrices = { [base]: 1100, [sister]: 1100 };
  }
  if (ok.has("surchargeEdit")) {
    const salt = { [base]: 150, [sister]: 150 };
    const pepper = { [base]: 250, [sister]: 250 };
    duoSalt = { ...salt };
    soloSalt = { ...salt };
    duoPepper = { ...pepper };
    soloPepper = { ...pepper };
  }
  if (ok.has("priceSolo")) {
    soloPrices = { [base]: 750, [sister]: 750 };
  }
  if (ok.has("statusDraft")) {
    status = "DRAFT";
  }
  if (ok.has("surchargeDetach")) {
    const salt = { [base]: 175, [sister]: 175 };
    const pepper = { [base]: 275, [sister]: 275 };
    duoSalt = { ...salt };
    soloSalt = { ...salt };
    duoPepper = { ...pepper };
    soloPepper = { ...pepper };
  }
  if (ok.has("detach")) {
    sharesBase = [];
    sharesSister = [];
  }
  if (ok.has("packPriceBase")) {
    duoPrices = { ...duoPrices, [base]: 1250 };
  }
  if (ok.has("componentPriceBase")) {
    saltPrices = { ...saltPrices, [base]: 450 };
  }
  if (ok.has("packSoloBase")) {
    soloPrices = { ...soloPrices, [base]: 775 };
  }
  const adjustments = s.outcomes.filter(
    (outcome) => outcome.op === "adjustStock" && outcome.status === 200,
  ).length;
  const saltStock = 10 - adjustments;
  let version = f.initialVersion;
  for (const op of RACE_PACK_PATCHES) {
    if (ok.has(op)) {
      version += 1;
    }
  }
  if (ok.has("detach")) {
    version += 1;
  }
  const saltVersion =
    f.initialSaltVersion +
    (ok.has("detach") ? 1 : 0) +
    (ok.has("componentPriceBase") ? 1 : 0);
  const pepperVersion =
    f.initialPepperVersion + (ok.has("detach") ? 1 : 0);
  const options = (
    salt: Record<string, number>,
    pepper: Record<string, number>,
  ): OptionModel[] => [
    {
      variantId: f.saltVariantId,
      prices: { ...saltPrices },
      surcharges: { ...salt },
    },
    {
      variantId: f.pepperVariantId,
      prices: { ...pepperPrices },
      surcharges: { ...pepper },
    },
  ];
  return {
    status,
    version,
    variants: [
      {
        id: f.variants.duo,
        prices: { ...duoPrices },
        slots: [
          {
            id: f.slots.duo.id,
            quantity: f.slots.duo.quantity,
            options: options(duoSalt, duoPepper),
          },
        ],
      },
      {
        id: f.variants.solo,
        prices: { ...soloPrices },
        slots: [
          {
            id: f.slots.solo.id,
            quantity: f.slots.solo.quantity,
            options: options(soloSalt, soloPepper),
          },
        ],
      },
    ],
    stores: [
      {
        key: "base",
        id: base,
        currency: f.currencies.base,
        shares: sharesBase,
      },
      {
        key: "sister",
        id: sister,
        currency: f.currencies.sister,
        shares: sharesSister,
      },
    ],
    components: {
      salt: {
        prices: { ...saltPrices },
        version: saltVersion,
        stock: { quantity: saltStock, reserved: 0 },
      },
      pepper: {
        prices: { ...pepperPrices },
        version: pepperVersion,
        stock: { quantity: 10, reserved: 0 },
      },
    },
  };
};

const contractExpected = (s: ContractSnap): ExpectedState => {
  const f = s.fixture;
  const ok = new Set(
    s.outcomes.filter((outcome) => outcome.status === 200).map(({ op }) => op),
  );
  const a = f.storeAId;
  const b = f.storeBId;
  const c = f.storeCId;
  const published = ok.has("publishPriced");
  const hasB = ok.has("addStoreBValid") && !ok.has("removeStoreB");
  const prices: Record<string, number> = {};
  let saltSurcharges: Record<string, number> = {};
  let pepperSurcharges: Record<string, number> = {};
  if (published) {
    prices[a] = 1000;
    prices[c] = 1000;
    if (hasB) {
      prices[b] = 900;
    }
    if (ok.has("sharedValid")) {
      saltSurcharges = { [a]: 300, [c]: 300, [b]: 300 };
      pepperSurcharges = { [a]: 350, [c]: 350, [b]: 350 };
    } else if (ok.has("addStoreBValid")) {
      saltSurcharges = { [a]: 100, [c]: 100, [b]: 50 };
      pepperSurcharges = { [a]: 200, [c]: 200, [b]: 150 };
    } else {
      saltSurcharges = { [a]: 100, [c]: 100 };
      pepperSurcharges = { [a]: 200, [c]: 200 };
    }
    if (!hasB) {
      delete saltSurcharges[b];
      delete pepperSurcharges[b];
    }
  }
  const saltPrices = { [a]: 400, [c]: 400 };
  const pepperPrices = { [a]: 800, [c]: 800 };
  let version = f.initialVersion;
  for (const op of CONTRACT_PATCHES) {
    if (ok.has(op)) {
      version += 1;
    }
  }
  return {
    status: published ? "PUBLISHED" : "DRAFT",
    version,
    variants: [
      {
        id: f.packVariantId,
        prices,
        slots: [
          {
            id: f.slotId,
            quantity: 2,
            options: [
              {
                variantId: f.saltVariantId,
                prices: saltPrices,
                surcharges: saltSurcharges,
              },
              {
                variantId: f.pepperVariantId,
                prices: pepperPrices,
                surcharges: pepperSurcharges,
              },
            ],
          },
        ],
      },
    ],
    stores: [
      {
        key: "a",
        id: a,
        currency: f.currencies.a,
        shares: [c],
      },
      {
        key: "b",
        id: b,
        currency: f.currencies.b,
        shares: [],
      },
      {
        key: "c",
        id: c,
        currency: f.currencies.c,
        shares: [a],
      },
    ],
  };
};

const assertSingleWinnerByVersion = (
  outcomes: Outcome[],
  ops: ReadonlySet<string>,
  name: string,
) => {
  const groups = new Map<number, Outcome[]>();
  for (const outcome of outcomes) {
    if (!ops.has(outcome.op) || outcome.sentVersion === null) {
      continue;
    }
    groups.set(outcome.sentVersion, [
      ...(groups.get(outcome.sentVersion) ?? []),
      outcome,
    ]);
  }
  for (const [version, group] of groups) {
    if (group.length < 2) {
      continue;
    }
    const wins = group.filter((outcome) => outcome.status === 200).length;
    const conflicts = group.filter(
      (outcome) =>
        outcome.status === 409 && outcome.code === "VERSION_CONFLICT",
    ).length;
    assert(
      wins === 1 && conflicts === group.length - 1,
      `${name}-${version}`,
      JSON.stringify(group),
    );
  }
};

const assertRaceOutcomes = (s: RaceSnap) => {
  assertSingleWinnerByVersion(
    s.outcomes,
    new Set<string>(RACE_PACK_PATCHES),
    "race-pack-version-single-winner",
  );
  assertSingleWinnerByVersion(
    s.outcomes,
    new Set(["componentPriceBase"]),
    "race-component-version-single-winner",
  );
  for (const outcome of s.outcomes) {
    if (outcome.op === "detach" || outcome.op === "adjustStock") {
      assert(
        outcome.status === 200 && outcome.code === null,
        `race-${outcome.op}-ok`,
        JSON.stringify(outcome),
      );
    }
  }
};

const assertContractOutcomes = (s: ContractSnap) => {
  const f = s.fixture;
  const byOp = new Map(s.outcomes.map((outcome) => [outcome.op, outcome]));
  const unresolved = byOp.get("unresolved");
  if (unresolved) {
    assert(
      unresolved.status === 422 && unresolved.code === "PATCH_REJECTED",
      "contract-unresolved-status",
      JSON.stringify(unresolved),
    );
    const codes = unresolved.problems.map(({ code }) => code).toSorted();
    assert(
      unresolved.problems.length === UNRESOLVED_CODES.length &&
        same(codes, UNRESOLVED_CODES),
      "contract-unresolved-problems-exact",
      JSON.stringify(unresolved.problems),
    );
    const idsOf = (code: string) =>
      unresolved.problems.find((problem) => problem.code === code)?.ids ?? [];
    assert(
      idsOf("STORE_NOT_FOUND").includes(f.missingStoreId),
      "contract-unresolved-missing-store",
      JSON.stringify(idsOf("STORE_NOT_FOUND")),
    );
    assert(
      idsOf("PRODUCT_VARIANT_NOT_FOUND").includes(f.missingVariantId),
      "contract-unresolved-missing-variant-owner",
      JSON.stringify(idsOf("PRODUCT_VARIANT_NOT_FOUND")),
    );
    assert(
      idsOf("BUNDLE_COMPONENT_NOT_FOUND").includes(f.missingVariantId),
      "contract-unresolved-missing-component",
      JSON.stringify(idsOf("BUNDLE_COMPONENT_NOT_FOUND")),
    );
    assert(
      idsOf("BUNDLE_OPTION_DUPLICATE").includes(f.missingVariantId),
      "contract-unresolved-duplicate-option",
      JSON.stringify(idsOf("BUNDLE_OPTION_DUPLICATE")),
    );
    assert(
      idsOf("BUNDLE_COLLECTION_NOT_FOUND").includes(f.missingCollectionId),
      "contract-unresolved-missing-collection",
      JSON.stringify(idsOf("BUNDLE_COLLECTION_NOT_FOUND")),
    );
    assert(
      idsOf("STOCK_NOT_FOUND").includes(f.missingInventoryId),
      "contract-unresolved-missing-inventory",
      JSON.stringify(idsOf("STOCK_NOT_FOUND")),
    );
    assert(
      idsOf("BUNDLE_SLOT_NOT_FOUND").includes(f.missingSlotId),
      "contract-unresolved-missing-slot",
      JSON.stringify(idsOf("BUNDLE_SLOT_NOT_FOUND")),
    );
  }
  const shared = byOp.get("sharedConflict");
  if (shared) {
    assert(
      shared.status === 422 &&
        shared.code === "PATCH_REJECTED" &&
        shared.problems.length === 1 &&
        shared.problems[0]?.code === "SHARED_PRICE_CONFLICT",
      "contract-shared-conflict-problems",
      JSON.stringify(shared),
    );
    const ids = [...(shared.problems[0]?.ids ?? [])].toSorted();
    assert(
      same(ids, [f.storeAId, f.storeCId].toSorted()),
      "contract-shared-conflict-stores",
      JSON.stringify(ids),
    );
  }
  const negative = byOp.get("negative");
  if (negative) {
    assert(
      negative.status === 422 && negative.errorType === "validation",
      "contract-negative-validation",
      JSON.stringify(negative),
    );
  }
  for (const op of ["publishMissing", "publishZero"] as const) {
    const outcome = byOp.get(op);
    if (outcome) {
      assert(
        outcome.status === 400 && outcome.code === "PUBLISH_PRICE_REQUIRED",
        `contract-${op}-required`,
        JSON.stringify(outcome),
      );
    }
  }
  const missingB = byOp.get("addStoreBMissing");
  if (missingB) {
    assert(
      missingB.status === 400 && missingB.code === "INVALID_BUNDLE",
      "contract-add-store-b-missing-surcharge",
      JSON.stringify(missingB),
    );
  }
};

const assertReply = (action: Act, reply: Outcome) => {
  const name = `${action.scenario}-${action.op}-outcome`;
  const bumped = () =>
    reply.version !== null &&
    action.version !== undefined &&
    reply.version === action.version + 1;
  if (
    action.op === "priceEdit" ||
    action.op === "surchargeEdit" ||
    action.op === "priceSolo" ||
    action.op === "statusDraft" ||
    action.op === "surchargeDetach"
  ) {
    const ok =
      (reply.status === 200 && reply.code === null && bumped()) ||
      (reply.status === 409 &&
        reply.code === "VERSION_CONFLICT" &&
        bumped());
    assert(ok, name, JSON.stringify(reply));
    return;
  }
  if (
    action.op === "packPriceBase" ||
    action.op === "packSoloBase" ||
    action.op === "componentPriceBase"
  ) {
    const ok =
      (reply.status === 200 && reply.code === null && bumped()) ||
      (reply.status === 409 &&
        reply.code === "VERSION_CONFLICT" &&
        bumped());
    assert(ok, name, JSON.stringify(reply));
    return;
  }
  if (action.op === "detach" || action.op === "adjustStock") {
    assert(
      reply.status === 200 && reply.code === null,
      name,
      JSON.stringify(reply),
    );
    return;
  }
  if (action.op === "publishMissing" || action.op === "publishZero") {
    assert(
      reply.status === 400 && reply.code === "PUBLISH_PRICE_REQUIRED",
      name,
      JSON.stringify(reply),
    );
    return;
  }
  if (action.op === "negative") {
    assert(
      reply.status === 422 && reply.errorType === "validation",
      name,
      JSON.stringify(reply),
    );
    return;
  }
  if (
    action.op === "publishPriced" ||
    action.op === "addStoreBValid" ||
    action.op === "sharedValid" ||
    action.op === "removeStoreB"
  ) {
    const ok =
      (reply.status === 200 && reply.code === null && bumped()) ||
      (reply.status === 409 &&
        reply.code === "VERSION_CONFLICT" &&
        bumped());
    assert(ok, name, JSON.stringify(reply));
    return;
  }
  if (action.op === "addStoreBMissing") {
    assert(
      reply.status === 400 && reply.code === "INVALID_BUNDLE",
      name,
      JSON.stringify(reply),
    );
    return;
  }
  if (action.op === "sharedConflict") {
    assert(
      reply.status === 422 &&
        reply.code === "PATCH_REJECTED" &&
        reply.problems.length === 1 &&
        reply.problems[0]?.code === "SHARED_PRICE_CONFLICT",
      name,
      JSON.stringify(reply),
    );
    return;
  }
  const codes = reply.problems.map(({ code }) => code).toSorted();
  assert(
    reply.status === 422 &&
      reply.code === "PATCH_REJECTED" &&
      reply.problems.length === UNRESOLVED_CODES.length &&
      same(codes, UNRESOLVED_CODES),
    name,
    JSON.stringify(reply),
  );
};

const raceChoices = (s: RaceSnap): Choice<Act>[] => {
  for (const [stage, ops] of RACE_STAGES.entries()) {
    const done = new Set(
      s.outcomes
        .filter((outcome) => outcome.stage === stage)
        .map((outcome) => outcome.op),
    );
    const missing = ops.filter((op) => !done.has(op));
    if (missing.length) {
      return missing.map((op) => {
        if (op === "componentPriceBase") {
          return choice<Act>({
            scenario: 0,
            op,
            stage,
            version: s.components.salt.version,
          });
        }
        if (op === "detach" || op === "adjustStock") {
          return choice<Act>({ scenario: 0, op, stage });
        }
        return choice<Act>({ scenario: 0, op, stage, version: s.pack.version });
      });
    }
  }
  return [];
};

const contractChoices = (s: ContractSnap): Choice<Act>[] => {
  const done = new Set(s.outcomes.map((outcome) => outcome.op));
  const index = CONTRACT_OPS.findIndex((op) => !done.has(op));
  if (index < 0) {
    return [];
  }
  return [
    choice<Act>({
      scenario: 1,
      op: CONTRACT_OPS[index] as ContractOp,
      stage: index,
      version: s.pack.version,
    }),
  ];
};

export default test<Act, {}, { shop: typeof shop }>({
  id: "pack-store-prices-races",
  description:
    "Pack prices and choice surcharges per store stay exact across create, patch, publish, shared and detached stores, same-version races and unresolved references, with every drift empty.",
  maxSteps: 14,
  concurrency: 2,
  hosts: { shop },
  state: () => ({}),
  choices(w): Choice<Act>[] {
    const s = w.snapshots.shop;
    if (s.scenario === 0) {
      return raceChoices(s);
    }
    return contractChoices(s);
  },
  act(w, action) {
    w.hosts.shop.send(action);
  },
  reply(_w, sent, raw) {
    assertReply(sent.action as Act, raw as Outcome);
  },
  check(w) {
    const s = w.snapshots.shop;
    assertDrifts(s.drifts);
    if (s.scenario === 0) {
      assertRaceOutcomes(s);
      const expected = raceExpected(s);
      assertPackAndStores(s.pack, expected, s.stores, "race");
      for (const key of ["salt", "pepper"] as const) {
        const observed = s.components[key];
        const wanted = expected.components?.[key] as ComponentModelExpected;
        assert(
          same(observed.prices, wanted.prices),
          `race-${key}-prices-exact`,
          JSON.stringify({ observed: observed.prices, expected: wanted.prices }),
        );
        assert(
          observed.version === wanted.version,
          `race-${key}-version`,
          `version ${observed.version}, expected ${wanted.version}`,
        );
        assert(
          observed.stock.quantity === wanted.stock.quantity &&
            observed.stock.reserved === wanted.stock.reserved,
          `race-${key}-stock-exact`,
          JSON.stringify({ observed: observed.stock, expected: wanted.stock }),
        );
      }
      return;
    }
    assertContractOutcomes(s);
    const expected = contractExpected(s);
    assertPackAndStores(s.pack, expected, s.stores, "contract");
  },
});
