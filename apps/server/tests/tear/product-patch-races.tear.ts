import type { Choice } from "@anomaly/tear/mbt";

import {
  spiceWorldPriceListId,
  spiceWorldStoreId,
  testDb,
} from "../tear/harness";
import { installStubs } from "../tear/stubs";

const { treaty } = await import("@elysia/eden");
const { productsRouter } = await import("@rechop/server/modules/products");
const mbt = await import("@anomaly/tear/mbt");
const { choice, host, test } = mbt;
const assert: typeof mbt.assert = mbt.assert;
const { cartKeyDrift, levelDrift, listingDrift, priceListListingDrift } =
  await import("../utils/drift");
const {
  createSessionCookie,
  createTestCategory,
  insertProducts,
  insertVariant,
  LOCALE,
  mockStripe,
} = await import("../utils/helper");

await mockStripe();
const admin = treaty(productsRouter, {
  headers: { cookie: await createSessionCookie(testDb) },
});

type Status = "DRAFT" | "PUBLISHED";

interface ModelFields {
  description: string;
  name: string;
  price: number;
  status: Status;
  stock: number;
  version: number;
}

interface Model extends ModelFields {
  deleted: boolean;
}

type Act =
  | { op: "patchDescription"; description: string; version: number }
  | { op: "patchName"; name: string; version: number }
  | { op: "patchPrice"; amount: number; version: number }
  | { op: "patchStock"; adjust: number; version: number }
  | { op: "patchStatus"; status: Status; version: number }
  | { op: "patchUnresolved"; version: number }
  | { op: "patchDuplicate"; version: number }
  | { op: "delete" };

interface Reply {
  code?: string;
  errorType?: string;
  model?: ModelFields;
  problemCodes?: string[];
  problemCount?: number;
  property?: string;
  status: number;
  version?: number;
}

interface ListingRow {
  stockCount: number;
  stockDimension: string | null;
  stockState: string;
  totalStock: number | null;
  variantCount: number;
}

interface PriceListRow {
  priceListId: string;
  priceMax: number;
  priceMin: number;
  variantCount: number;
}

interface Actual {
  description?: string;
  exists: boolean;
  name?: string;
  price?: number;
  status?: Status;
  stock?: number;
  version?: number;
}

interface Snap {
  actual: Actual;
  drifts: {
    listing: string[];
    priceList: { priceListId: string; productId: string }[];
    cartKey: string[];
    level: string[];
  };
  listing: ListingRow | null;
  model: Model;
  priceList: PriceListRow | null;
  suffix: string;
}

interface Trial {
  inventoryId: string;
  model: Model;
  productId: string;
  suffix: string;
  variantId: string;
}

const MISSING_CATEGORY = "00000000-0000-4000-8000-000000000001";
const MISSING_COLLECTION = "00000000-0000-4000-8000-000000000002";
const MISSING_INVENTORY = "00000000-0000-4000-8000-000000000003";
const MISSING_IMAGE = "00000000-0000-4000-8000-000000000004";
const MISSING_VARIANT = "00000000-0000-4000-8000-000000000005";
const UNRESOLVED_CODES = [
  "PRODUCT_CATEGORY_NOT_FOUND",
  "PRODUCT_COLLECTION_NOT_FOUND",
  "PRODUCT_IMAGE_NOT_FOUND",
  "PRODUCT_STOCK_NOT_FOUND",
  "PRODUCT_VARIANT_NOT_FOUND",
];

const priced = (amount: number) => [{ storeId: spiceWorldStoreId, amount }];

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

const fieldsOf = (data: {
  version: number;
  status: string;
  translations: Record<
    string,
    { name: string; slug: string; description: string }
  >;
  variants: { prices: Record<string, number> }[];
  inventories?: { quantity: number }[];
}): ModelFields => {
  const text = data.translations[LOCALE];
  return {
    version: data.version,
    name: text?.name ?? "MISSING",
    description: text?.description ?? "MISSING",
    price: data.variants[0]?.prices[spiceWorldStoreId] ?? -1,
    status: data.status as Status,
    stock: data.inventories?.[0]?.quantity ?? -1,
  };
};

const errorValue = (error: unknown) =>
  (error as { value?: Record<string, unknown> } | null)?.value ?? {};

type ValidAct = Exclude<
  Act,
  { op: "delete" } | { op: "patchUnresolved" } | { op: "patchDuplicate" }
>;

const patchUnresolved = async (
  productId: string,
  version: number,
): Promise<Reply> => {
  const { error, status } = await admin.products({ id: productId }).patch(
    {
      categoryId: MISSING_CATEGORY,
      collections: { add: [MISSING_COLLECTION] },
      inventories: { delete: [MISSING_INVENTORY] },
      images: { delete: [MISSING_IMAGE] },
      variants: { delete: [MISSING_VARIANT] },
    },
    { headers: { "x-version": version } },
  );
  const value = errorValue(error);
  const details = value.details as
    { problems?: { code?: string }[] } | undefined;
  const problems = details?.problems ?? [];
  return {
    status,
    code: typeof value.code === "string" ? value.code : undefined,
    version: typeof value.version === "number" ? value.version : undefined,
    problemCount: problems.length,
    problemCodes: problems.flatMap(({ code }) =>
      typeof code === "string" ? [code] : [],
    ),
  };
};

const patchDuplicate = async (
  trial: Trial,
  version: number,
): Promise<Reply> => {
  const { error, status } = await admin.products({ id: trial.productId }).patch(
    {
      variants: {
        update: [
          {
            id: trial.variantId,
            prices: { update: priced(999) },
          },
        ],
        delete: [trial.variantId],
      },
    },
    { headers: { "x-version": version } },
  );
  const value = errorValue(error);
  return {
    status,
    property: typeof value.property === "string" ? value.property : undefined,
    errorType: typeof value.type === "string" ? value.type : undefined,
  };
};

const deleteProduct = async (trial: Trial): Promise<Reply> => {
  const { error, status } = await admin
    .products({ id: trial.productId })
    .delete();
  const value = errorValue(error);
  return {
    status,
    code: typeof value.code === "string" ? value.code : undefined,
  };
};

const validPatchBody = (trial: Trial, action: ValidAct) => {
  switch (action.op) {
    case "patchDescription":
      return {
        translations: {
          update: [{ locale: LOCALE, description: action.description }],
        },
      };
    case "patchName":
      return {
        translations: { update: [{ locale: LOCALE, name: action.name }] },
      };
    case "patchPrice":
      return {
        variants: {
          update: [
            {
              id: trial.variantId,
              prices: { update: priced(action.amount) },
            },
          ],
        },
      };
    case "patchStock":
      return {
        inventories: {
          update: [{ id: trial.inventoryId, adjust: action.adjust }],
        },
      };
    case "patchStatus":
      return { status: action.status };
    default:
      throw new Error("unknown patch action");
  }
};

const patchValid = async (trial: Trial, action: ValidAct): Promise<Reply> => {
  const { data, error, status } = await admin
    .products({ id: trial.productId })
    .patch(validPatchBody(trial, action) as never, {
      headers: { "x-version": action.version },
    });
  const value = errorValue(error);
  if (status === 200 && data && data.kind === "SINGLE") {
    const observed = fieldsOf(data);
    if (!trial.model.deleted) {
      trial.model = { ...observed, deleted: false };
    }
    return { status, version: observed.version, model: observed };
  }
  return {
    status,
    code: typeof value.code === "string" ? value.code : undefined,
    version: typeof value.version === "number" ? value.version : undefined,
  };
};

const productsHost = host<Trial, Act, Reply, Snap>({
  open: async (ctx) => {
    installStubs();
    const currentTrial = trialSequence;
    trialSequence += 1;
    const suffix = `${suffixOf(ctx.seed)}${lettersOf(currentTrial)}`;
    const category = await createTestCategory({
      testDb,
      name: `category ${suffix}`,
      attributeCount: 0,
    });
    const id = Bun.randomUUIDv7();
    await insertProducts(testDb.db, [
      {
        id,
        name: `fixture ${suffix}`,
        description: "initial description",
        status: "DRAFT",
        categoryId: category.id,
        updatedAt: new Date(),
      },
    ]);
    const variant = await insertVariant(testDb.db, {
      productId: id,
      price: 1000,
      stock: 10,
      lowStockAt: 0,
      sku: `sku-${suffix}`,
    });
    const { data, status } = await admin
      .products({ id })
      .get({ query: { locale: LOCALE } });
    if (status !== 200 || !data || data.kind !== "SINGLE") {
      throw new Error("fixture product could not be read");
    }
    return {
      productId: id,
      variantId: variant.id,
      inventoryId: variant.inventoryId,
      suffix,
      model: { ...fieldsOf(data), deleted: false },
    };
  },
  act: async (trial, action) => {
    if (action.op === "delete") {
      const reply = await deleteProduct(trial);
      if (reply.status === 200) {
        trial.model = { ...trial.model, deleted: true };
      }
      return reply;
    }
    if (action.op === "patchUnresolved") {
      return await patchUnresolved(trial.productId, action.version);
    }
    if (action.op === "patchDuplicate") {
      return await patchDuplicate(trial, action.version);
    }
    return await patchValid(trial, action);
  },
  observe: async (trial) => {
    const { data, status } = await admin
      .products({ id: trial.productId })
      .get({ query: { locale: LOCALE } });
    const actual: Actual =
      status === 200 && data && data.kind === "SINGLE"
        ? { exists: true, ...fieldsOf(data) }
        : { exists: false };
    const [listing, priceList, listingD, priceListD, cartKeyD, levelD] =
      await Promise.all([
        testDb.db.query.productListing.findFirst({
          where: { productId: trial.productId },
          columns: {
            stockState: true,
            totalStock: true,
            stockCount: true,
            variantCount: true,
            stockDimension: true,
          },
        }),
        testDb.db.query.priceListListing.findFirst({
          where: {
            productId: trial.productId,
            priceListId: spiceWorldPriceListId,
          },
          columns: {
            priceListId: true,
            variantCount: true,
            priceMin: true,
            priceMax: true,
          },
        }),
        listingDrift(testDb),
        priceListListingDrift(testDb),
        cartKeyDrift(testDb),
        levelDrift(testDb),
      ]);
    return {
      model: { ...trial.model },
      suffix: trial.suffix,
      actual,
      listing: listing ?? null,
      priceList: priceList ?? null,
      drifts: {
        listing: listingD,
        priceList: priceListD,
        cartKey: cartKeyD,
        level: levelD,
      },
    };
  },
  close: () => undefined,
});

interface RoundStats {
  deleteNotFound: number;
  deleteOk: number;
  deletes: number;
  duplicateRejected: number;
  duplicates: number;
  invalidConflict: number;
  invalidGone: number;
  invalidRejected: number;
  invalids: number;
  patchConflict: number;
  patches: number;
  patchGone: number;
  patchOk: number;
}

interface State {
  rounds: Record<string, RoundStats>;
}

const emptyRound = (): RoundStats => ({
  patches: 0,
  patchOk: 0,
  patchConflict: 0,
  patchGone: 0,
  deletes: 0,
  deleteOk: 0,
  deleteNotFound: 0,
  invalids: 0,
  invalidRejected: 0,
  invalidConflict: 0,
  invalidGone: 0,
  duplicates: 0,
  duplicateRejected: 0,
});

const recordDelete = (round: RoundStats, reply: Reply) => {
  round.deletes += 1;
  if (reply.status === 200) {
    round.deleteOk += 1;
    return;
  }
  if (reply.status === 404) {
    round.deleteNotFound += 1;
    assert(
      reply.code === "PRODUCT_NOT_FOUND",
      "delete-404-product-not-found",
      `delete returned 404 ${reply.code ?? ""}`,
    );
    return;
  }
  assert(
    false,
    "delete-outcome-valid",
    `delete returned ${reply.status} ${reply.code ?? ""}`,
  );
};

const recordUnresolved = (round: RoundStats, reply: Reply) => {
  round.invalids += 1;
  if (reply.status === 422) {
    round.invalidRejected += 1;
    assert(
      reply.code === "PATCH_REJECTED",
      "unresolved-422-code",
      `unresolved patch returned 422 ${reply.code ?? ""}`,
    );
    assert(
      reply.problemCount === 5,
      "unresolved-422-problem-count",
      `expected 5 problems, got ${reply.problemCount ?? -1}`,
    );
    for (const code of UNRESOLVED_CODES) {
      assert(
        reply.problemCodes?.includes(code) === true,
        `unresolved-422-problem-${code}`,
        `missing problem ${code} in ${JSON.stringify(reply.problemCodes)}`,
      );
    }
    return;
  }
  if (reply.status === 409) {
    round.invalidConflict += 1;
    assert(
      reply.code === "VERSION_CONFLICT",
      "unresolved-409-version-conflict",
      `unresolved patch returned 409 ${reply.code ?? ""}`,
    );
    return;
  }
  if (reply.status === 404) {
    round.invalidGone += 1;
    assert(
      reply.code === "PRODUCT_NOT_FOUND",
      "unresolved-404-product-not-found",
      `unresolved patch returned 404 ${reply.code ?? ""}`,
    );
    return;
  }
  assert(
    false,
    "unresolved-unexpected-status",
    `unresolved patch returned ${reply.status} ${reply.code ?? ""}`,
  );
};

const recordDuplicate = (round: RoundStats, reply: Reply) => {
  round.duplicates += 1;
  if (reply.status === 422) {
    round.duplicateRejected += 1;
  }
  assert(
    reply.status === 422,
    "duplicate-422-status",
    `duplicate patch returned ${reply.status}`,
  );
  assert(
    reply.errorType === "validation",
    "duplicate-422-validation-type",
    `duplicate patch returned type ${reply.errorType ?? ""}`,
  );
  assert(
    reply.property === "/variants",
    "duplicate-422-property",
    `duplicate patch returned property ${reply.property ?? ""}`,
  );
};

const recordValidPatch = (
  round: RoundStats,
  action: ValidAct,
  reply: Reply,
) => {
  round.patches += 1;
  if (reply.status === 200) {
    round.patchOk += 1;
    assert(
      reply.model !== undefined,
      "patch-200-model-present",
      "patch 200 had no product model",
    );
    assert(
      reply.version === action.version + 1,
      "patch-version-bumped-once",
      `sent ${action.version}, got ${reply.version ?? -1}`,
    );
    return;
  }
  if (reply.status === 409) {
    round.patchConflict += 1;
    assert(
      reply.code === "VERSION_CONFLICT",
      "patch-409-version-conflict",
      `patch returned 409 ${reply.code ?? ""}`,
    );
    assert(
      reply.version === action.version + 1,
      "patch-409-current-version",
      `sent ${action.version}, conflict at ${reply.version ?? -1}`,
    );
    return;
  }
  if (reply.status === 404) {
    round.patchGone += 1;
    assert(
      reply.code === "PRODUCT_NOT_FOUND",
      "patch-404-product-not-found",
      `patch returned 404 ${reply.code ?? ""}`,
    );
    return;
  }
  assert(
    false,
    "patch-unexpected-status",
    `${action.op} returned ${reply.status} ${reply.code ?? ""}`,
  );
};

const checkDrifts = (s: Snap) => {
  assert(
    s.drifts.listing.length === 0,
    "listing-drift-empty",
    `listing drift: ${JSON.stringify(s.drifts.listing)}`,
  );
  assert(
    s.drifts.priceList.length === 0,
    "price-list-drift-empty",
    `price list drift: ${JSON.stringify(s.drifts.priceList)}`,
  );
  assert(
    s.drifts.cartKey.length === 0,
    "cart-key-drift-empty",
    `cart key drift: ${JSON.stringify(s.drifts.cartKey)}`,
  );
  assert(
    s.drifts.level.length === 0,
    "level-drift-empty",
    `level drift: ${JSON.stringify(s.drifts.level)}`,
  );
};

const checkRounds = (
  rounds: Readonly<Record<string, Readonly<RoundStats>>>,
) => {
  for (const round of Object.values(rounds)) {
    if (
      round.patches >= 2 &&
      round.deletes === 0 &&
      round.invalids === 0 &&
      round.duplicates === 0
    ) {
      assert(
        round.patchOk === 1 && round.patchConflict === round.patches - 1,
        "round-patch-single-winner",
        `round outcomes ${JSON.stringify(round)}`,
      );
    }
    if (round.deletes === 1 && round.patches === 1) {
      assert(
        round.deleteOk === 1 &&
          round.patchOk + round.patchGone === 1 &&
          round.patchConflict === 0,
        "round-delete-patch-serialized",
        `round outcomes ${JSON.stringify(round)}`,
      );
    }
    if (round.deletes === 1 && round.duplicates === 1) {
      assert(
        round.deleteOk === 1 && round.duplicateRejected === 1,
        "round-delete-duplicate-resolved",
        `round outcomes ${JSON.stringify(round)}`,
      );
    }
    if (round.invalids === 1) {
      assert(
        round.invalidRejected + round.invalidConflict + round.invalidGone === 1,
        "round-invalid-resolved",
        `round outcomes ${JSON.stringify(round)}`,
      );
    }
    if (round.duplicates === 1) {
      assert(
        round.duplicateRejected === 1,
        "round-duplicate-rejected",
        `round outcomes ${JSON.stringify(round)}`,
      );
    }
  }
};

const checkListing = (block: ListingRow, model: Model) => {
  assert(
    block.stockState === (model.stock > 0 ? "in" : "out"),
    "listing-stock-state-exact",
    `listing ${block.stockState} for stock ${model.stock}`,
  );
  assert(
    block.variantCount === 1,
    "listing-variant-count-exact",
    `listing variantCount ${block.variantCount}`,
  );
  assert(
    block.stockCount === 1,
    "listing-stock-count-exact",
    `listing stockCount ${block.stockCount}`,
  );
  assert(
    block.totalStock === model.stock,
    "listing-total-stock-exact",
    `listing ${block.totalStock} model ${model.stock}`,
  );
  assert(
    block.stockDimension === "COUNT",
    "listing-dimension-exact",
    `listing dimension ${block.stockDimension}`,
  );
};

const checkPriceList = (block: PriceListRow, model: Model) => {
  assert(
    block.priceListId === spiceWorldPriceListId,
    "price-list-row-id-exact",
    `price list row id ${block.priceListId}`,
  );
  assert(
    block.variantCount === 1,
    "price-list-variant-count-exact",
    `price list variantCount ${block.variantCount}`,
  );
  assert(
    block.priceMin === model.price,
    "price-list-min-exact",
    `price list min ${block.priceMin} model ${model.price}`,
  );
  assert(
    block.priceMax === model.price,
    "price-list-max-exact",
    `price list max ${block.priceMax} model ${model.price}`,
  );
};

const checkDeleted = (s: Snap) => {
  assert(
    !s.actual.exists,
    "deleted-product-absent",
    "deleted product is still readable",
  );
  assert(
    s.listing === null,
    "deleted-listing-row-absent",
    `listing row after delete: ${JSON.stringify(s.listing)}`,
  );
  assert(
    s.priceList === null,
    "deleted-price-list-row-absent",
    `price list row after delete: ${JSON.stringify(s.priceList)}`,
  );
};

const checkLive = (s: Snap) => {
  assert(
    s.actual.exists,
    "live-product-present",
    "live product is not readable",
  );
  if (!s.actual.exists) {
    return;
  }
  assert(
    s.actual.version === s.model.version,
    "product-version-matches",
    `route ${s.actual.version} model ${s.model.version}`,
  );
  assert(
    s.actual.name === s.model.name,
    "product-name-matches",
    `route ${s.actual.name} model ${s.model.name}`,
  );
  assert(
    s.actual.description === s.model.description,
    "product-description-matches",
    `route ${s.actual.description} model ${s.model.description}`,
  );
  assert(
    s.actual.price === s.model.price,
    "product-price-matches",
    `route ${s.actual.price} model ${s.model.price}`,
  );
  assert(
    s.actual.status === s.model.status,
    "product-status-matches",
    `route ${s.actual.status} model ${s.model.status}`,
  );
  assert(
    s.actual.stock === s.model.stock,
    "product-stock-matches",
    `route ${s.actual.stock} model ${s.model.stock}`,
  );
  assert(
    s.listing !== null,
    "listing-row-present",
    "live product has no listing row",
  );
  if (s.listing) {
    checkListing(s.listing, s.model);
  }
  assert(
    s.priceList !== null,
    "price-list-row-present",
    "live product has no price list listing row",
  );
  if (s.priceList) {
    checkPriceList(s.priceList, s.model);
  }
};

export default test<Act, State, { products: typeof productsHost }>({
  id: "product-patch-races",
  description:
    "Concurrent product PATCH bodies, price/stock/status edits, unresolved references and deletes stay serialized and drift-free.",
  maxSteps: 14,
  concurrency: 2,
  hosts: { products: productsHost },
  state: () => ({ rounds: {} }),
  choices(w): Choice<Act>[] {
    const s = w.snapshots.products;
    const { model } = s;
    if (model.deleted) {
      return [];
    }
    const { version } = model;
    const actions: Choice<Act>[] = [];

    for (const description of [
      "first description",
      "second description",
      "third description",
    ]
      .filter((text) => text !== model.description)
      .slice(0, 2)) {
      actions.push(
        choice<Act>({ op: "patchDescription", description, version }),
      );
    }
    for (const name of [
      `name ${s.suffix} red`,
      `name ${s.suffix} blue`,
      `name ${s.suffix} gold`,
    ]
      .filter((text) => text !== model.name)
      .slice(0, 2)) {
      actions.push(choice<Act>({ op: "patchName", name, version }));
    }
    for (const amount of [1111, 2222, 3333]
      .filter((value) => value !== model.price)
      .slice(0, 2)) {
      actions.push(choice<Act>({ op: "patchPrice", amount, version }));
    }
    actions.push(
      choice<Act>({
        op: "patchStatus",
        status: model.status === "PUBLISHED" ? "DRAFT" : "PUBLISHED",
        version,
      }),
    );
    actions.push(
      choice<Act>({
        op: "patchStock",
        adjust: model.stock === 0 ? 5 : -Math.min(5, model.stock),
        version,
      }),
    );
    actions.push(choice<Act>({ op: "patchUnresolved", version }));
    actions.push(choice<Act>({ op: "patchDuplicate", version }));
    actions.push(choice<Act>({ op: "delete" }));
    return actions;
  },
  act(w, action) {
    w.hosts.products.send(action);
  },
  reply(w, sent, raw) {
    const reply = raw as Reply;
    const { action } = sent;
    const key = String(sent.step);
    const round = w.state.rounds[key] ?? emptyRound();
    w.state.rounds[key] = round;

    if (action.op === "delete") {
      recordDelete(round, reply);
      return;
    }
    if (action.op === "patchUnresolved") {
      recordUnresolved(round, reply);
      return;
    }
    if (action.op === "patchDuplicate") {
      recordDuplicate(round, reply);
      return;
    }
    recordValidPatch(round, action, reply);
  },
  check(w) {
    const s = w.snapshots.products;
    checkDrifts(s);
    checkRounds(w.state.rounds);
    if (s.model.deleted) {
      checkDeleted(s);
      return;
    }
    checkLive(s);
  },
});
