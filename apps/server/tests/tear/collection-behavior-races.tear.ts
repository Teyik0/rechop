import type { Choice } from "@anomaly/tear/mbt";

import { testDb } from "../tear/harness";
import { installStubs } from "../tear/stubs";

const { treaty } = await import("@elysia/eden");
const { collectionRouter } = await import("@rechop/server/modules/collections");
const { localeRouter } = await import("@rechop/server/modules/locales");
const { productsRouter } = await import("@rechop/server/modules/products");
const mbt = await import("@anomaly/tear/mbt");
const { choice, host, test } = mbt;
const assert: typeof mbt.assert = mbt.assert;
const { cartKeyDrift, listingDrift, priceListListingDrift } =
  await import("../utils/drift");
const {
  createSessionCookie,
  createTestProducts,
  createTestVariant,
  LOCALE,
  mockStripe,
} = await import("../utils/helper");
const { collectionProductTable, productTable } =
  await import("../../drizzle/schema");
const { inArray } = await import("drizzle-orm");

await mockStripe();
const cookie = await createSessionCookie(testDb);
const collectionApi = treaty(collectionRouter, { headers: { cookie } });
const localeApi = treaty(localeRouter, { headers: { cookie } });
const productApi = treaty(productsRouter, { headers: { cookie } });

type ProductKey = "p0" | "p1" | "p2" | "p3" | "p4";
type CollectionKey = "doomed" | "doomedMember" | "main" | "race";
type Status = "DRAFT" | "PUBLISHED";

const PRODUCT_KEYS: ProductKey[] = ["p0", "p1", "p2", "p3", "p4"];
const COLLECTION_KEYS: CollectionKey[] = [
  "doomed",
  "doomedMember",
  "main",
  "race",
];
const MISSING_PRODUCT = "00000000-0000-4000-8000-000000000001";
const EXPECTED_INVALID_PROBLEMS = [
  "TRANSLATION_NOT_FOUND",
  "TRANSLATION_LOCALE_NOT_FOUND",
  "COLLECTION_PRODUCT_NOT_FOUND",
];
const EXPECTED_LOCALE_GONE_PROBLEMS = [
  "TRANSLATION_NOT_FOUND",
  "TRANSLATION_LOCALE_NOT_FOUND",
];

type Act =
  | { op: "raceOrder"; version: number }
  | { op: "raceRenameFr"; version: number; name: string }
  | { op: "raceEmptyBody"; version: number }
  | { op: "raceEmptyRefs"; version: number }
  | { op: "raceInvalidRefs"; version: number }
  | { op: "raceDuplicateIds"; version: number }
  | { op: "mainReorder"; version: number; target: ProductKey[]; name: string }
  | {
      op: "productPatchChange";
      product: ProductKey;
      version: number;
      add?: CollectionKey[];
      remove?: CollectionKey[];
    }
  | {
      op: "productPatchDraftAdd";
      product: ProductKey;
      version: number;
      add: CollectionKey[];
    }
  | {
      op: "productPatchStatus";
      product: ProductKey;
      version: number;
      status: Status;
    }
  | {
      op: "productPatchNoop";
      product: ProductKey;
      version: number;
      add: CollectionKey[];
    }
  | { op: "productDelete"; product: ProductKey }
  | {
      op: "mainDeleteRaceReplace";
      version: number;
      target: ProductKey[];
    }
  | { op: "doomedDelete" }
  | { op: "doomedPatch"; version: number; name: string }
  | { op: "doomedMemberDelete" }
  | {
      op: "doomedMemberProductAdd";
      version: number;
      add: CollectionKey[];
    }
  | { op: "raceReferences"; version: number }
  | { op: "raceRenameEs"; version: number; name: string }
  | { op: "localeEsDelete" }
  | { op: "raceRenameEsAfterDelete"; version: number; name: string }
  | {
      op: "schemaInvalid";
      variant: "duplicateRefs" | "bothOrders";
      version: number;
    }
  | { op: "deleteGone"; target: "doomed" | "doomedMember" };

interface Reply {
  code?: string;
  collectionKeys?: string[];
  detail?: string;
  errorType?: string;
  errorVersion?: number;
  name?: Record<string, string>;
  problemCodes?: string[];
  problemCount?: number;
  productKeys?: ProductKey[];
  productStatus?: string;
  property?: string;
  status: number;
  version?: number;
}

interface CollectionSnap {
  code: string | null;
  duplicateCount: number;
  exists: boolean;
  membershipCount: number;
  membershipKeys: string[];
  name: Record<string, string>;
  orphanCount: number;
  productKeys: ProductKey[];
  status: number;
  version: number;
}

interface ProductSnap {
  collectionKeys: string[];
  exists: boolean;
  status: string | null;
  version: number;
}

interface ListedCollection {
  id: string;
  key: CollectionKey;
  name: Record<string, string>;
  productKeys: ProductKey[];
  version: number;
}

interface Initial {
  doomedMemberName: string;
  doomedMemberProductKeys: ProductKey[];
  doomedMemberVersion: number;
  doomedName: string;
  doomedProductKeys: ProductKey[];
  doomedVersion: number;
  mainFr: string;
  mainProductKeys: ProductKey[];
  mainVersion: number;
  productStatuses: Record<ProductKey, Status>;
  productVersions: Record<ProductKey, number>;
  raceEs: string;
  raceFr: string;
  raceProductKeys: ProductKey[];
  raceVersion: number;
}

interface Snap {
  collections: Record<CollectionKey, CollectionSnap>;
  collectionsList: {
    entries: ListedCollection[];
    status: number;
  };
  drifts: {
    cartKey: string[];
    listing: string[];
    priceList: { priceListId: string; productId: string }[];
  };
  initial: Initial;
  listings: {
    main: ProductKey[];
    mainPublished: ProductKey[];
    race: ProductKey[];
  };
  membership: {
    duplicateCount: number;
    orphanCount: number;
    totalRows: number;
  };
  products: Record<ProductKey, ProductSnap>;
  suffix: string;
}

interface RoundCount {
  conflict: number;
  ok: number;
  total: number;
}

interface EmptyRound {
  ok: number;
  total: number;
}

interface InvalidRound {
  patchRejected: number;
  schemaRejected: number;
  total: number;
}

interface DeletePatchRound {
  deleteNotFound: number;
  deleteOk: number;
  deletes: number;
  patchConflict: number;
  patches: number;
  patchGone: number;
  patchOk: number;
}

interface MemberRound {
  deleteNotFound: number;
  deleteOk: number;
  deletes: number;
  patchConflict: number;
  patches: number;
  patchOk: number;
  patchRejected: number;
}

interface EsRound {
  localeDeleteNotFound: number;
  localeDeleteOk: number;
  localeDeletes: number;
  patchConflict: number;
  patches: number;
  patchOk: number;
  patchRejected: number;
}

interface SchemaRound {
  rejected: number;
  total: number;
}

interface State {
  doomed: {
    byStep: Record<string, DeletePatchRound>;
    deleted: boolean;
    name: string | null;
    notFoundAgain: number;
    versionBumps: number;
  };
  doomedMember: {
    byStep: Record<string, MemberRound>;
    deleted: boolean;
    keys: ProductKey[] | null;
    notFoundAgain: number;
    versionBumps: number;
  };
  empty: {
    byStep: Record<string, EmptyRound>;
  };
  esRace: {
    byStep: Record<string, EsRound>;
  };
  invalid: {
    byStep: Record<string, InvalidRound>;
  };
  main: {
    deleteRaceSetOk: number;
    deleteRaceSetRejected: number;
    fr: string | null;
    keys: ProductKey[] | null;
    noopOk: number;
    p4AddOk: number;
    productChangesOk: number;
    reorderOk: number;
    versionBumps: number;
  };
  products: {
    bumps: Record<string, number>;
    deleteRaceOk: number;
    deleteRaceRejected: number;
    deleted: ProductKey[];
    p2DeleteOk: number;
    statusOk: number;
    statuses: Record<string, Status>;
  };
  race: {
    byStep: Record<string, RoundCount>;
    esDeleted: boolean;
    lastEs: string | null;
    lastFr: string | null;
    lastProductKeys: ProductKey[] | null;
    successes: number;
  };
  schema: {
    byStep: Record<string, SchemaRound>;
  };
}

interface Trial {
  collectionHandles: Record<CollectionKey, string>;
  collectionIds: Record<CollectionKey, string>;
  initial: Initial;
  keyByCollectionId: Record<string, CollectionKey>;
  keyById: Record<string, ProductKey>;
  productIds: Record<ProductKey, string>;
  suffix: string;
}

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

const errorValue = (error: unknown) =>
  ((error as { value?: Record<string, unknown> } | null | undefined)?.value ??
    {}) as Record<string, unknown>;

const codeOf = (value: Record<string, unknown>) =>
  typeof value.code === "string" ? value.code : undefined;

const detailOf = (value: Record<string, unknown>) =>
  typeof value.detail === "string" ? value.detail : undefined;

const errorTypeOf = (value: Record<string, unknown>) =>
  typeof value.type === "string" ? value.type : undefined;

const propertyOf = (value: Record<string, unknown>) =>
  typeof value.property === "string" ? value.property : undefined;

const errorVersionOf = (value: Record<string, unknown>) =>
  typeof value.version === "number" ? value.version : undefined;

const problemCodesOf = (value: Record<string, unknown>) => {
  const details = value.details as { problems?: unknown } | undefined;
  const problems = Array.isArray(details?.problems)
    ? (details.problems as { code?: unknown }[])
    : [];
  return problems.flatMap(({ code }) =>
    typeof code === "string" ? [code] : [],
  );
};

const sortedRecord = (record: Record<string, string>) =>
  Object.fromEntries(
    Object.entries(record).sort(([left], [right]) =>
      left < right ? -1 : left > right ? 1 : 0,
    ),
  );

const mappedProductKeys = (ids: readonly string[], trial: Trial) =>
  ids.map((id) => trial.keyById[id] ?? id);

const mappedCollectionKeys = (ids: readonly string[], trial: Trial) =>
  ids.map((id) => trial.keyByCollectionId[id] ?? id);

const collectionReply = (
  status: number,
  data: unknown,
  error: unknown,
  trial: Trial,
): Reply => {
  const value = errorValue(error);
  const problemCodes = problemCodesOf(value);
  const payload =
    data &&
    typeof data === "object" &&
    "name" in data &&
    "productIds" in data &&
    "version" in data
      ? (data as {
          name: Record<string, string>;
          productIds: string[];
          version: number;
        })
      : undefined;
  return {
    status,
    code: codeOf(value),
    detail: detailOf(value),
    errorType: errorTypeOf(value),
    errorVersion: errorVersionOf(value),
    property: propertyOf(value),
    problemCodes,
    problemCount: problemCodes.length,
    version: payload?.version,
    name: payload?.name ? sortedRecord(payload.name) : undefined,
    productKeys: payload?.productIds
      ? (mappedProductKeys(payload.productIds, trial) as ProductKey[])
      : undefined,
  };
};

const productReply = (
  status: number,
  data: unknown,
  error: unknown,
  trial: Trial,
): Reply => {
  const value = errorValue(error);
  const single =
    data && typeof data === "object" && (data as { kind?: string }).kind === "SINGLE"
      ? (data as {
          collectionIds: string[];
          status: string;
          version: number;
        })
      : undefined;
  const problemCodes = problemCodesOf(value);
  return {
    status,
    code: codeOf(value),
    detail: detailOf(value),
    errorType: errorTypeOf(value),
    errorVersion: errorVersionOf(value),
    property: propertyOf(value),
    problemCodes,
    problemCount: problemCodes.length,
    version: single?.version,
    productStatus: single?.status,
    collectionKeys: single
      ? mappedCollectionKeys(single.collectionIds, trial)
      : undefined,
  };
};

const emptyCount = (): EmptyRound => ({ total: 0, ok: 0 });
const invalidStep = (): InvalidRound => ({
  total: 0,
  patchRejected: 0,
  schemaRejected: 0,
});
const deletePatchStep = (): DeletePatchRound => ({
  deletes: 0,
  deleteOk: 0,
  deleteNotFound: 0,
  patches: 0,
  patchOk: 0,
  patchConflict: 0,
  patchGone: 0,
});
const memberStep = (): MemberRound => ({
  deletes: 0,
  deleteOk: 0,
  deleteNotFound: 0,
  patches: 0,
  patchOk: 0,
  patchConflict: 0,
  patchRejected: 0,
});
const esStep = (): EsRound => ({
  localeDeletes: 0,
  localeDeleteOk: 0,
  localeDeleteNotFound: 0,
  patches: 0,
  patchOk: 0,
  patchConflict: 0,
  patchRejected: 0,
});
const schemaStep = (): SchemaRound => ({ total: 0, rejected: 0 });

const collectionWorld = host<Trial, Act, Reply, Snap>({
  open: async (ctx) => {
    installStubs();
    const currentTrial = trialSequence;
    trialSequence += 1;
    const suffix = `${suffixOf(ctx.seed)}${lettersOf(currentTrial)}`;

    await localeApi.locales({ code: "es" }).patch({ enabled: false });
    await localeApi.locales({ code: "es" }).delete();
    const createdLocale = await localeApi.locales.post({ code: "es" });
    if (createdLocale.status !== 201) {
      throw new Error(
        `could not add fixture locale es: ${createdLocale.status}`,
      );
    }

    const products = await createTestProducts(testDb, 4);
    const pricedVariant = await createTestVariant(testDb, {
      price: 1000,
      stock: 5,
      status: "PUBLISHED",
    });
    const productIds = {
      p0: products[0]?.id as string,
      p1: products[1]?.id as string,
      p2: products[2]?.id as string,
      p3: products[3]?.id as string,
      p4: pricedVariant.productId,
    } as Record<ProductKey, string>;
    const keyById = Object.fromEntries(
      PRODUCT_KEYS.map((key) => [productIds[key], key]),
    ) as Record<string, ProductKey>;

    const names = {
      main: `main ${suffix}`,
      raceFr: `race fr ${suffix}`,
      raceEs: `race es ${suffix}`,
      doomed: `doomed ${suffix}`,
      doomedMember: `doomed member ${suffix}`,
    };
    const handles = {
      main: `main-${suffix}`,
      race: `race-${suffix}`,
      doomed: `doomed-${suffix}`,
      doomedMember: `doomed-member-${suffix}`,
    };

    const [createdRace, createdMain, createdDoomed, createdMember] =
      await Promise.all([
        collectionApi.collections.post({
          handle: handles.race,
          translations: [
            { locale: LOCALE, name: names.raceFr },
            { locale: "es", name: names.raceEs },
          ],
          productIds: [productIds.p0, productIds.p1],
        }),
        collectionApi.collections.post({
          handle: handles.main,
          translations: [{ locale: LOCALE, name: names.main }],
          productIds: [productIds.p0, productIds.p1, productIds.p2],
        }),
        collectionApi.collections.post({
          handle: handles.doomed,
          translations: [{ locale: LOCALE, name: names.doomed }],
          productIds: [productIds.p0, productIds.p1],
        }),
        collectionApi.collections.post({
          handle: handles.doomedMember,
          translations: [{ locale: LOCALE, name: names.doomedMember }],
          productIds: [productIds.p0],
        }),
      ]);

    if (createdRace.status !== 201 || !createdRace.data) {
      throw new Error(`race collection: ${createdRace.status}`);
    }
    if (createdMain.status !== 201 || !createdMain.data) {
      throw new Error(`main collection: ${createdMain.status}`);
    }
    if (createdDoomed.status !== 201 || !createdDoomed.data) {
      throw new Error(`doomed collection: ${createdDoomed.status}`);
    }
    if (createdMember.status !== 201 || !createdMember.data) {
      throw new Error(`member collection: ${createdMember.status}`);
    }

    const collectionIds = {
      race: createdRace.data.id,
      main: createdMain.data.id,
      doomed: createdDoomed.data.id,
      doomedMember: createdMember.data.id,
    } as Record<CollectionKey, string>;
    const keyByCollectionId = Object.fromEntries(
      COLLECTION_KEYS.map((key) => [collectionIds[key], key]),
    ) as Record<string, CollectionKey>;

    const productResults = await Promise.all(
      PRODUCT_KEYS.map((key) =>
        productApi.products({ id: productIds[key] }).get({
          query: { locale: LOCALE },
        }),
      ),
    );
    const productVersions = {} as Record<ProductKey, number>;
    const productStatuses = {} as Record<ProductKey, Status>;
    for (const [index, key] of PRODUCT_KEYS.entries()) {
      const result = productResults[index];
      if (result?.status !== 200 || !result.data || result.data.kind !== "SINGLE") {
        throw new Error(`fixture product ${key} could not be read`);
      }
      productVersions[key] = result.data.version;
      productStatuses[key] = result.data.status as Status;
    }

    return {
      suffix,
      collectionIds,
      collectionHandles: handles,
      keyByCollectionId,
      keyById,
      productIds,
      initial: {
        raceVersion: createdRace.data.version,
        raceFr: names.raceFr,
        raceEs: names.raceEs,
        raceProductKeys: ["p0", "p1"],
        mainVersion: createdMain.data.version,
        mainFr: names.main,
        mainProductKeys: ["p0", "p1", "p2"],
        doomedVersion: createdDoomed.data.version,
        doomedName: names.doomed,
        doomedProductKeys: ["p0", "p1"],
        doomedMemberVersion: createdMember.data.version,
        doomedMemberName: names.doomedMember,
        doomedMemberProductKeys: ["p0"],
        productVersions,
        productStatuses,
      },
    };
  },
  act: async (trial, action) => {
    switch (action.op) {
      case "raceOrder": {
        const { data, error, status } = await collectionApi
          .collections({ id: trial.collectionIds.race })
          .patch(
            { productIds: [trial.productIds.p1, trial.productIds.p0] },
            { headers: { "x-version": action.version } },
          );
        return collectionReply(status, data, error, trial);
      }
      case "raceRenameFr": {
        const { data, error, status } = await collectionApi
          .collections({ id: trial.collectionIds.race })
          .patch(
            {
              translations: {
                update: [{ locale: LOCALE, name: action.name }],
              },
            },
            { headers: { "x-version": action.version } },
          );
        return collectionReply(status, data, error, trial);
      }
      case "raceEmptyBody": {
        const { data, error, status } = await collectionApi
          .collections({ id: trial.collectionIds.race })
          .patch({}, { headers: { "x-version": action.version } });
        return collectionReply(status, data, error, trial);
      }
      case "raceEmptyRefs": {
        const { data, error, status } = await collectionApi
          .collections({ id: trial.collectionIds.race })
          .patch(
            { products: { add: [], remove: [] } },
            { headers: { "x-version": action.version } },
          );
        return collectionReply(status, data, error, trial);
      }
      case "raceInvalidRefs": {
        const { error, status } = await collectionApi
          .collections({ id: trial.collectionIds.race })
          .patch(
            {
              translations: {
                update: [{ locale: "en", name: `missing ${trial.suffix}` }],
              },
              productIds: [MISSING_PRODUCT],
            },
            { headers: { "x-version": action.version } },
          );
        return collectionReply(status, undefined, error, trial);
      }
      case "raceDuplicateIds": {
        const { error, status } = await collectionApi
          .collections({ id: trial.collectionIds.race })
          .patch(
            { productIds: [trial.productIds.p0, trial.productIds.p0] },
            { headers: { "x-version": action.version } },
          );
        return collectionReply(status, undefined, error, trial);
      }
      case "mainReorder": {
        const targetIds = action.target.map((key) => trial.productIds[key]);
        const { data, error, status } = await collectionApi
          .collections({ id: trial.collectionIds.main })
          .patch(
            {
              productIds: targetIds,
              translations: {
                update: [{ locale: LOCALE, name: action.name }],
              },
            },
            { headers: { "x-version": action.version } },
          );
        return collectionReply(status, data, error, trial);
      }
      case "productPatchChange": {
        const collections: { add?: string[]; remove?: string[] } = {};
        if (action.add) {
          collections.add = action.add.map((key) => trial.collectionIds[key]);
        }
        if (action.remove) {
          collections.remove = action.remove.map(
            (key) => trial.collectionIds[key],
          );
        }
        const { data, error, status } = await productApi
          .products({ id: trial.productIds[action.product] })
          .patch({ collections }, { headers: { "x-version": action.version } });
        return productReply(status, data, error, trial);
      }
      case "productPatchDraftAdd": {
        const { data, error, status } = await productApi
          .products({ id: trial.productIds[action.product] })
          .patch(
            {
              status: "DRAFT",
              collections: {
                add: action.add.map((key) => trial.collectionIds[key]),
              },
            },
            { headers: { "x-version": action.version } },
          );
        return productReply(status, data, error, trial);
      }
      case "productPatchStatus": {
        const { data, error, status } = await productApi
          .products({ id: trial.productIds[action.product] })
          .patch(
            { status: action.status },
            { headers: { "x-version": action.version } },
          );
        return productReply(status, data, error, trial);
      }
      case "productPatchNoop": {
        const { data, error, status } = await productApi
          .products({ id: trial.productIds[action.product] })
          .patch(
            {
              collections: {
                add: action.add.map((key) => trial.collectionIds[key]),
              },
            },
            { headers: { "x-version": action.version } },
          );
        return productReply(status, data, error, trial);
      }
      case "productDelete": {
        const { data, error, status } = await productApi
          .products({ id: trial.productIds[action.product] })
          .delete();
        return productReply(status, data, error, trial);
      }
      case "mainDeleteRaceReplace": {
        const targetIds = action.target.map((key) => trial.productIds[key]);
        const { data, error, status } = await collectionApi
          .collections({ id: trial.collectionIds.main })
          .patch(
            { productIds: targetIds },
            { headers: { "x-version": action.version } },
          );
        return collectionReply(status, data, error, trial);
      }
      case "doomedDelete": {
        const { data, error, status } = await collectionApi
          .collections({ id: trial.collectionIds.doomed })
          .delete();
        return collectionReply(status, data, error, trial);
      }
      case "doomedPatch": {
        const { data, error, status } = await collectionApi
          .collections({ id: trial.collectionIds.doomed })
          .patch(
            {
              translations: {
                update: [{ locale: LOCALE, name: action.name }],
              },
            },
            { headers: { "x-version": action.version } },
          );
        return collectionReply(status, data, error, trial);
      }
      case "doomedMemberDelete": {
        const { data, error, status } = await collectionApi
          .collections({ id: trial.collectionIds.doomedMember })
          .delete();
        return collectionReply(status, data, error, trial);
      }
      case "doomedMemberProductAdd": {
        const { data, error, status } = await productApi
          .products({ id: trial.productIds.p1 })
          .patch(
            {
              collections: {
                add: action.add.map((key) => trial.collectionIds[key]),
              },
            },
            { headers: { "x-version": action.version } },
          );
        return productReply(status, data, error, trial);
      }
      case "raceReferences": {
        const { data, error, status } = await collectionApi
          .collections({ id: trial.collectionIds.race })
          .patch(
            {
              products: {
                add: [trial.productIds.p3],
                remove: [trial.productIds.p0],
              },
            },
            { headers: { "x-version": action.version } },
          );
        return collectionReply(status, data, error, trial);
      }
      case "raceRenameEs": {
        const { data, error, status } = await collectionApi
          .collections({ id: trial.collectionIds.race })
          .patch(
            {
              translations: {
                update: [{ locale: "es", name: action.name }],
              },
            },
            { headers: { "x-version": action.version } },
          );
        return collectionReply(status, data, error, trial);
      }
      case "localeEsDelete": {
        const { error, status } = await localeApi
          .locales({ code: "es" })
          .delete();
        return collectionReply(status, undefined, error, trial);
      }
      case "raceRenameEsAfterDelete": {
        const { data, error, status } = await collectionApi
          .collections({ id: trial.collectionIds.race })
          .patch(
            {
              translations: {
                update: [{ locale: "es", name: action.name }],
              },
            },
            { headers: { "x-version": action.version } },
          );
        return collectionReply(status, data, error, trial);
      }
      case "schemaInvalid": {
        const body =
          action.variant === "duplicateRefs"
            ? {
                products: {
                  add: [trial.productIds.p0],
                  remove: [trial.productIds.p0],
                },
              }
            : {
                products: { add: [trial.productIds.p0] },
                productIds: [trial.productIds.p1],
              };
        const { error, status } = await collectionApi
          .collections({ id: trial.collectionIds.race })
          .patch(body, { headers: { "x-version": action.version } });
        return collectionReply(status, undefined, error, trial);
      }
      case "deleteGone": {
        const { data, error, status } = await collectionApi
          .collections({ id: trial.collectionIds[action.target] })
          .delete();
        return collectionReply(status, data, error, trial);
      }
    }
  },
  observe: async (trial) => {
    const [raceRes, mainRes, doomedRes, memberRes, listRes] = await Promise.all([
      collectionApi.collections({ id: trial.collectionIds.race }).get(),
      collectionApi.collections({ id: trial.collectionIds.main }).get(),
      collectionApi.collections({ id: trial.collectionIds.doomed }).get(),
      collectionApi
        .collections({ id: trial.collectionIds.doomedMember })
        .get(),
      collectionApi.collections.get(),
    ]);
    const productResults = await Promise.all(
      PRODUCT_KEYS.map((key) =>
        productApi.products({ id: trial.productIds[key] }).get({
          query: { locale: LOCALE },
        }),
      ),
    );
    const [mainListingRes, mainPublishedRes, raceListingRes] = await Promise.all(
      [
        productApi.products.get({
          query: { locale: LOCALE, collection: trial.collectionHandles.main },
        }),
        productApi.products.get({
          query: {
            locale: LOCALE,
            collection: trial.collectionHandles.main,
            status: "PUBLISHED",
          },
        }),
        productApi.products.get({
          query: { locale: LOCALE, collection: trial.collectionHandles.race },
        }),
      ],
    );

    const productIds = PRODUCT_KEYS.map((key) => trial.productIds[key]);
    const collectionIds = COLLECTION_KEYS.map(
      (key) => trial.collectionIds[key],
    );
    const [productRows, membershipRows, listing, priceList, cartKey] =
      await Promise.all([
        testDb.db
          .select({ id: productTable.id })
          .from(productTable)
          .where(inArray(productTable.id, productIds)),
        testDb.db
          .select({
            collectionId: collectionProductTable.collectionId,
            productId: collectionProductTable.productId,
            position: collectionProductTable.position,
          })
          .from(collectionProductTable)
          .where(inArray(collectionProductTable.collectionId, collectionIds)),
        listingDrift(testDb),
        priceListListingDrift(testDb),
        cartKeyDrift(testDb),
      ]);

    const existing = new Set(productRows.map(({ id }) => id));
    const bodyOf = (res: {
      status: number;
      data?: {
        name: Record<string, string>;
        productIds: string[];
        version: number;
      } | null;
      error?: unknown;
    }) => (res.status === 200 && res.data ? res.data : null);
    const rowsOf = (key: CollectionKey) =>
      membershipRows
        .filter((row) => row.collectionId === trial.collectionIds[key])
        .sort((left, right) => left.position - right.position);
    const collectionSnap = (key: CollectionKey, res: typeof raceRes) => {
      const data = bodyOf(res);
      const rows = rowsOf(key);
      const keys = mappedProductKeys(
        rows.map((row) => row.productId),
        trial,
      );
      const code = codeOf(errorValue(res.error));
      return {
        exists: data !== null,
        status: res.status,
        code: data ? null : (code ?? null),
        version: data?.version ?? -1,
        name: data?.name ? sortedRecord(data.name) : {},
        productKeys: data?.productIds
          ? (mappedProductKeys(data.productIds, trial) as ProductKey[])
          : [],
        membershipKeys: keys,
        membershipCount: rows.length,
        orphanCount: rows.filter((row) => !existing.has(row.productId)).length,
        duplicateCount: keys.length - new Set(keys).size,
      };
    };

    const collections = {
      race: collectionSnap("race", raceRes),
      main: collectionSnap("main", mainRes),
      doomed: collectionSnap("doomed", doomedRes),
      doomedMember: collectionSnap("doomedMember", memberRes),
    } as Record<CollectionKey, CollectionSnap>;

    const listEntries: ListedCollection[] = [];
    if (listRes.status === 200 && listRes.data) {
      for (const entry of listRes.data) {
        const key = trial.keyByCollectionId[entry.id];
        if (key) {
          listEntries.push({
            id: entry.id,
            key,
            version: entry.version,
            name: sortedRecord(entry.name),
            productKeys: mappedProductKeys(
              entry.productIds,
              trial,
            ) as ProductKey[],
          });
        }
      }
    }

    const products = {} as Record<ProductKey, ProductSnap>;
    for (const [index, key] of PRODUCT_KEYS.entries()) {
      const res = productResults[index];
      const single =
        res?.status === 200 && res.data && res.data.kind === "SINGLE"
          ? res.data
          : null;
      products[key] = {
        exists: single !== null,
        status: single?.status ?? null,
        version: single?.version ?? -1,
        collectionKeys: single
          ? mappedCollectionKeys(single.collectionIds, trial).sort()
          : [],
      };
    }

    const listingKeys = (res: typeof mainListingRes) =>
      (res.data ?? []).map(
        (item) => trial.keyById[item.id] ?? item.id,
      ) as ProductKey[];

    return {
      suffix: trial.suffix,
      initial: trial.initial,
      collections,
      collectionsList: {
        status: listRes.status,
        entries: listEntries,
      },
      products,
      listings: {
        main: listingKeys(mainListingRes),
        mainPublished: listingKeys(mainPublishedRes),
        race: listingKeys(raceListingRes),
      },
      membership: {
        totalRows: membershipRows.length,
        orphanCount: membershipRows.filter((row) => !existing.has(row.productId))
          .length,
        duplicateCount:
          membershipRows.length -
          new Set(
            membershipRows.map(
              (row) => `${row.collectionId}:${row.productId}`,
            ),
          ).size,
      },
      drifts: {
        listing,
        priceList,
        cartKey,
      },
    };
  },
  close: () => undefined,
});

export default test<Act, State, { collections: typeof collectionWorld }>({
  id: "collection-behavior-races",
  description:
    "Collection ordered replacements, references, translations, concurrent version races, deletes, product membership edits and locale removal stay exact, serialized and drift-free.",
  maxSteps: 16,
  concurrency: 2,
  hosts: { collections: collectionWorld },
  state: () => ({
    race: {
      byStep: {},
      successes: 0,
      lastFr: null,
      lastEs: null,
      lastProductKeys: null,
      esDeleted: false,
    },
    empty: { byStep: {} },
    invalid: { byStep: {} },
    main: {
      keys: null,
      fr: null,
      versionBumps: 0,
      reorderOk: 0,
      productChangesOk: 0,
      p4AddOk: 0,
      noopOk: 0,
      deleteRaceSetOk: 0,
      deleteRaceSetRejected: 0,
    },
    products: {
      bumps: {},
      statuses: {},
      deleted: [],
      p2DeleteOk: 0,
      statusOk: 0,
      deleteRaceOk: 0,
      deleteRaceRejected: 0,
    },
    doomed: {
      byStep: {},
      deleted: false,
      name: null,
      notFoundAgain: 0,
      versionBumps: 0,
    },
    doomedMember: {
      byStep: {},
      deleted: false,
      keys: null,
      notFoundAgain: 0,
      versionBumps: 0,
    },
    esRace: { byStep: {} },
    schema: { byStep: {} },
  }),
  choices(w): Choice<Act>[] {
    const s = w.snapshots.collections;
    const raceVersion = s.collections.race.version;
    const mainVersion = s.collections.main.version;
    const step = w.step;

    if (step === 1) {
      return [
        choice<Act>({ op: "raceOrder", version: raceVersion }),
        choice<Act>({
          op: "raceRenameFr",
          version: raceVersion,
          name: `race fr renamed ${s.suffix}`,
        }),
      ];
    }
    if (step === 2) {
      return [
        choice<Act>({ op: "raceEmptyBody", version: raceVersion }),
        choice<Act>({ op: "raceEmptyRefs", version: raceVersion }),
      ];
    }
    if (step === 3) {
      return [
        choice<Act>({ op: "raceInvalidRefs", version: raceVersion }),
        choice<Act>({ op: "raceDuplicateIds", version: raceVersion }),
      ];
    }
    if (step === 4) {
      return [
        choice<Act>({
          op: "mainReorder",
          version: mainVersion,
          target: ["p2", "p0", "p1"],
          name: `main renamed ${s.suffix}`,
        }),
      ];
    }
    if (step === 5) {
      return [
        choice<Act>({
          op: "productPatchChange",
          product: "p3",
          version: s.products.p3.version,
          add: ["main"],
        }),
        choice<Act>({
          op: "productPatchChange",
          product: "p0",
          version: s.products.p0.version,
          remove: ["main"],
        }),
      ];
    }
    if (step === 6) {
      return [
        choice<Act>({
          op: "productPatchDraftAdd",
          product: "p4",
          version: s.products.p4.version,
          add: ["main"],
        }),
      ];
    }
    if (step === 7) {
      return [
        choice<Act>({
          op: "productPatchStatus",
          product: "p4",
          version: s.products.p4.version,
          status: "PUBLISHED",
        }),
      ];
    }
    if (step === 8) {
      return [
        choice<Act>({ op: "productDelete", product: "p2" }),
        choice<Act>({
          op: "mainDeleteRaceReplace",
          version: mainVersion,
          target: ["p2", "p0"],
        }),
      ];
    }
    if (step === 9) {
      return [
        choice<Act>({ op: "doomedDelete" }),
        choice<Act>({
          op: "doomedPatch",
          version: s.collections.doomed.version,
          name: `doomed renamed ${s.suffix}`,
        }),
      ];
    }
    if (step === 10) {
      return [
        choice<Act>({ op: "doomedMemberDelete" }),
        choice<Act>({
          op: "doomedMemberProductAdd",
          version: s.products.p1.version,
          add: ["doomedMember"],
        }),
      ];
    }
    if (step === 11) {
      return [
        choice<Act>({ op: "raceReferences", version: raceVersion }),
        choice<Act>({
          op: "raceRenameEs",
          version: raceVersion,
          name: `race es renamed ${s.suffix}`,
        }),
      ];
    }
    if (step === 12) {
      return [
        choice<Act>({ op: "localeEsDelete" }),
        choice<Act>({
          op: "raceRenameEsAfterDelete",
          version: raceVersion,
          name: `race es after ${s.suffix}`,
        }),
      ];
    }
    if (step === 13) {
      return [
        choice<Act>({
          op: "schemaInvalid",
          variant: "duplicateRefs",
          version: raceVersion,
        }),
        choice<Act>({
          op: "schemaInvalid",
          variant: "bothOrders",
          version: raceVersion,
        }),
      ];
    }
    if (step === 14) {
      return [choice<Act>({ op: "deleteGone", target: "doomed" })];
    }
    if (step === 15) {
      return [choice<Act>({ op: "deleteGone", target: "doomedMember" })];
    }
    return [];
  },
  act(w, action) {
    w.hosts.collections.send(action);
  },
  reply(w, sent, raw) {
    const reply = raw as Reply;
    const action = sent.action as Act;
    const stepKey = String(sent.step);
    const s = w.snapshots.collections;
    const st = w.state;

    const recordRaceRound = () => {
      const round = st.race.byStep[stepKey] ?? {
        total: 0,
        ok: 0,
        conflict: 0,
      };
      st.race.byStep[stepKey] = round;
      round.total += 1;
      return round;
    };

    if (
      action.op === "raceOrder" ||
      action.op === "raceRenameFr" ||
      action.op === "raceReferences" ||
      action.op === "raceRenameEs"
    ) {
      const round = recordRaceRound();
      if (reply.status === 200) {
        round.ok += 1;
        st.race.successes += 1;
        assert(
          reply.version === action.version + 1,
          "race-patch-version-bumped-once",
          `sent ${action.version}, got ${reply.version ?? -1}`,
        );
        if (action.op === "raceOrder") {
          assert(
            JSON.stringify(reply.productKeys) ===
              JSON.stringify(["p1", "p0"]),
            "race-order-returned",
            `got ${(reply.productKeys ?? []).join(",")}`,
          );
          st.race.lastProductKeys = ["p1", "p0"];
        } else if (action.op === "raceRenameFr") {
          assert(
            reply.name?.[LOCALE] === action.name,
            "race-fr-name-applied",
            `got ${reply.name?.[LOCALE] ?? ""}`,
          );
          st.race.lastFr = action.name;
        } else if (action.op === "raceReferences") {
          assert(
            JSON.stringify(reply.productKeys) === JSON.stringify(["p1", "p3"]),
            "race-references-returned",
            `got ${(reply.productKeys ?? []).join(",")}`,
          );
          st.race.lastProductKeys = ["p1", "p3"];
        } else {
          assert(
            reply.name?.es === action.name,
            "race-es-name-applied",
            `got ${reply.name?.es ?? ""}`,
          );
          assert(
            reply.name?.[LOCALE] === s.collections.race.name[LOCALE],
            "race-fr-preserved",
            `got ${reply.name?.[LOCALE] ?? ""}`,
          );
          st.race.lastEs = action.name;
        }
        return;
      }
      if (reply.status === 409) {
        round.conflict += 1;
        assert(
          reply.code === "VERSION_CONFLICT",
          "race-patch-409-code",
          `returned ${reply.code ?? ""}`,
        );
        assert(
          reply.errorVersion === action.version + 1,
          "race-patch-409-version",
          `sent ${action.version}, conflict at ${reply.errorVersion ?? -1}`,
        );
        return;
      }
      assert(
        false,
        "race-patch-outcome-valid",
        `${action.op} returned ${reply.status} ${reply.code ?? ""}`,
      );
      return;
    }

    if (action.op === "raceEmptyBody" || action.op === "raceEmptyRefs") {
      const round = st.empty.byStep[stepKey] ?? emptyCount();
      st.empty.byStep[stepKey] = round;
      round.total += 1;
      assert(
        reply.status === 200,
        "empty-patch-200",
        `returned ${reply.status} ${reply.code ?? ""}`,
      );
      round.ok += 1;
      assert(
        reply.version === action.version,
        "empty-patch-version-unchanged",
        `sent ${action.version}, got ${reply.version ?? -1}`,
      );
      assert(
        JSON.stringify(reply.productKeys) ===
          JSON.stringify(s.collections.race.productKeys),
        "empty-patch-products-unchanged",
        `got ${(reply.productKeys ?? []).join(",")}`,
      );
      assert(
        JSON.stringify(reply.name) ===
          JSON.stringify(s.collections.race.name),
        "empty-patch-name-unchanged",
        `got ${JSON.stringify(reply.name)}`,
      );
      return;
    }

    if (action.op === "raceInvalidRefs") {
      const round = st.invalid.byStep[stepKey] ?? invalidStep();
      st.invalid.byStep[stepKey] = round;
      round.total += 1;
      assert(
        reply.status === 422,
        "invalid-refs-422",
        `returned ${reply.status} ${reply.code ?? ""}`,
      );
      assert(
        reply.code === "PATCH_REJECTED",
        "invalid-refs-patch-rejected",
        `returned ${reply.code ?? ""}`,
      );
      assert(
        reply.problemCount === EXPECTED_INVALID_PROBLEMS.length,
        "invalid-refs-problem-count",
        `got ${reply.problemCount ?? -1}`,
      );
      assert(
        JSON.stringify(reply.problemCodes) ===
          JSON.stringify(EXPECTED_INVALID_PROBLEMS),
        "invalid-refs-lists-all-problems",
        `got ${JSON.stringify(reply.problemCodes)}`,
      );
      round.patchRejected += 1;
      return;
    }

    if (action.op === "raceDuplicateIds") {
      const round = st.invalid.byStep[stepKey] ?? invalidStep();
      st.invalid.byStep[stepKey] = round;
      round.total += 1;
      assert(
        reply.status === 422,
        "duplicate-ids-422",
        `returned ${reply.status} ${reply.code ?? ""}`,
      );
      assert(
        reply.errorType === "validation",
        "duplicate-ids-validation",
        `returned ${reply.errorType ?? ""}`,
      );
      assert(
        (reply.property ?? "").startsWith("/productIds"),
        "duplicate-ids-property",
        `returned ${reply.property ?? ""}`,
      );
      round.schemaRejected += 1;
      return;
    }

    if (action.op === "mainReorder") {
      if (reply.status === 409) {
        assert(
          reply.code === "VERSION_CONFLICT",
          "main-reorder-409-code",
          `returned ${reply.code ?? ""}`,
        );
        assert(
          reply.errorVersion === action.version + 1,
          "main-reorder-409-version",
          `sent ${action.version}, conflict at ${reply.errorVersion ?? -1}`,
        );
        return;
      }
      assert(
        reply.status === 200,
        "main-reorder-200",
        `returned ${reply.status} ${reply.code ?? ""}`,
      );
      assert(
        reply.version === action.version + 1,
        "main-reorder-version-bumped",
        `sent ${action.version}, got ${reply.version ?? -1}`,
      );
      assert(
        JSON.stringify(reply.productKeys) === JSON.stringify(action.target),
        "main-reorder-returned",
        `got ${(reply.productKeys ?? []).join(",")}`,
      );
      assert(
        reply.name?.[LOCALE] === action.name,
        "main-reorder-name-applied",
        `got ${reply.name?.[LOCALE] ?? ""}`,
      );
      st.main.reorderOk += 1;
      st.main.keys = [...action.target];
      st.main.fr = action.name;
      st.main.versionBumps += 1;
      return;
    }

    if (action.op === "productPatchChange") {
      if (reply.status === 409) {
        assert(
          reply.code === "VERSION_CONFLICT",
          "product-change-409-code",
          `returned ${reply.code ?? ""}`,
        );
        assert(
          reply.errorVersion === action.version + 1,
          "product-change-409-version",
          `sent ${action.version}, conflict at ${reply.errorVersion ?? -1}`,
        );
        return;
      }
      assert(
        reply.status === 200,
        "product-change-200",
        `p ${action.product} returned ${reply.status} ${reply.code ?? ""}`,
      );
      assert(
        reply.version === action.version + 1,
        "product-change-version-bumped",
        `p ${action.product} sent ${action.version}, got ${reply.version ?? -1}`,
      );
      st.products.bumps[action.product] =
        (st.products.bumps[action.product] ?? 0) + 1;
      st.main.productChangesOk += 1;
      st.main.versionBumps += 1;
      const current = st.main.keys ?? s.initial.mainProductKeys;
      let nextKeys = [...current];
      for (const remove of action.remove ?? []) {
        if (remove === "main") {
          nextKeys = nextKeys.filter((key) => key !== action.product);
        }
      }
      for (const add of action.add ?? []) {
        if (add === "main" && !nextKeys.includes(action.product)) {
          nextKeys.push(action.product);
        }
      }
      st.main.keys = nextKeys;
      if (action.add?.includes("main")) {
        assert(
          reply.collectionKeys?.includes("main") === true,
          "product-change-added-main",
          `collections ${JSON.stringify(reply.collectionKeys)}`,
        );
      }
      if (action.remove?.includes("main")) {
        assert(
          reply.collectionKeys?.includes("main") !== true,
          "product-change-removed-main",
          `collections ${JSON.stringify(reply.collectionKeys)}`,
        );
      }
      return;
    }

    if (action.op === "productPatchDraftAdd") {
      if (reply.status === 409) {
        assert(
          reply.code === "VERSION_CONFLICT",
          "product-draft-add-409-code",
          `returned ${reply.code ?? ""}`,
        );
        assert(
          reply.errorVersion === action.version + 1,
          "product-draft-add-409-version",
          `sent ${action.version}, conflict at ${reply.errorVersion ?? -1}`,
        );
        return;
      }
      assert(
        reply.status === 200,
        "product-draft-add-200",
        `returned ${reply.status} ${reply.code ?? ""}`,
      );
      assert(
        reply.version === action.version + 1,
        "product-draft-add-version",
        `got ${reply.version ?? -1}`,
      );
      assert(
        reply.productStatus === "DRAFT",
        "product-draft-add-status",
        `got ${reply.productStatus ?? ""}`,
      );
      assert(
        reply.collectionKeys?.includes("main") === true,
        "product-draft-add-collection",
        `collections ${JSON.stringify(reply.collectionKeys)}`,
      );
      st.products.bumps[action.product] =
        (st.products.bumps[action.product] ?? 0) + 1;
      st.products.statuses[action.product] = "DRAFT";
      st.main.p4AddOk += 1;
      st.main.versionBumps += 1;
      const current = st.main.keys ?? s.initial.mainProductKeys;
      st.main.keys = current.includes(action.product)
        ? [...current]
        : [...current, action.product];
      return;
    }

    if (action.op === "productPatchStatus") {
      if (reply.status === 409) {
        assert(
          reply.code === "VERSION_CONFLICT",
          "product-status-409-code",
          `returned ${reply.code ?? ""}`,
        );
        assert(
          reply.errorVersion === action.version + 1,
          "product-status-409-version",
          `sent ${action.version}, conflict at ${reply.errorVersion ?? -1}`,
        );
        return;
      }
      assert(
        reply.status === 200,
        "product-status-200",
        `returned ${reply.status} ${reply.code ?? ""}`,
      );
      assert(
        reply.version === action.version + 1,
        "product-status-version",
        `got ${reply.version ?? -1}`,
      );
      assert(
        reply.productStatus === action.status,
        "product-status-applied",
        `got ${reply.productStatus ?? ""}`,
      );
      st.products.bumps[action.product] =
        (st.products.bumps[action.product] ?? 0) + 1;
      st.products.statuses[action.product] = action.status;
      st.products.statusOk += 1;
      return;
    }

    if (action.op === "productPatchNoop") {
      assert(
        reply.status === 200,
        "product-noop-200",
        `returned ${reply.status} ${reply.code ?? ""}`,
      );
      assert(
        reply.version === action.version,
        "product-noop-version-unchanged",
        `sent ${action.version}, got ${reply.version ?? -1}`,
      );
      assert(
        reply.collectionKeys?.includes("main") === true,
        "product-noop-keeps-collection",
        `collections ${JSON.stringify(reply.collectionKeys)}`,
      );
      st.main.noopOk += 1;
      return;
    }

    if (action.op === "productDelete") {
      if (reply.status === 404) {
        assert(
          reply.code === "PRODUCT_NOT_FOUND",
          "product-delete-404-code",
          `returned ${reply.code ?? ""}`,
        );
        return;
      }
      assert(
        reply.status === 200,
        "product-delete-200",
        `returned ${reply.status} ${reply.code ?? ""}`,
      );
      st.products.p2DeleteOk += 1;
      if (!st.products.deleted.includes(action.product)) {
        st.products.deleted.push(action.product);
      }
      return;
    }

    if (action.op === "mainDeleteRaceReplace") {
      if (reply.status === 409) {
        assert(
          reply.code === "VERSION_CONFLICT",
          "main-delete-race-409-code",
          `returned ${reply.code ?? ""}`,
        );
        assert(
          reply.errorVersion === action.version + 1,
          "main-delete-race-409-version",
          `sent ${action.version}, conflict at ${reply.errorVersion ?? -1}`,
        );
        return;
      }
      if (reply.status === 200) {
        assert(
          reply.version === action.version + 1,
          "main-delete-race-version",
          `sent ${action.version}, got ${reply.version ?? -1}`,
        );
        assert(
          JSON.stringify(reply.productKeys) === JSON.stringify(action.target),
          "main-delete-race-returned",
          `got ${(reply.productKeys ?? []).join(",")}`,
        );
        st.main.deleteRaceSetOk += 1;
        st.main.keys = [...action.target];
        st.main.versionBumps += 1;
        return;
      }
      if (reply.status === 422) {
        assert(
          reply.code === "PATCH_REJECTED",
          "main-delete-race-rejected-code",
          `returned ${reply.code ?? ""}`,
        );
        assert(
          reply.problemCodes?.includes("COLLECTION_PRODUCT_NOT_FOUND") === true,
          "main-delete-race-missing-product",
          `problems ${JSON.stringify(reply.problemCodes)}`,
        );
        st.main.deleteRaceSetRejected += 1;
        return;
      }
      assert(
        false,
        "main-delete-race-outcome-valid",
        `returned ${reply.status} ${reply.code ?? ""}`,
      );
      return;
    }

    if (action.op === "doomedDelete") {
      const round = st.doomed.byStep[stepKey] ?? deletePatchStep();
      st.doomed.byStep[stepKey] = round;
      round.deletes += 1;
      if (reply.status === 404) {
        round.deleteNotFound += 1;
        assert(
          reply.code === "COLLECTION_NOT_FOUND",
          "doomed-delete-404-code",
          `returned ${reply.code ?? ""}`,
        );
        st.doomed.deleted = true;
        return;
      }
      assert(
        reply.status === 200,
        "doomed-delete-200",
        `returned ${reply.status} ${reply.code ?? ""}`,
      );
      round.deleteOk += 1;
      st.doomed.deleted = true;
      return;
    }

    if (action.op === "doomedPatch") {
      const round = st.doomed.byStep[stepKey] ?? deletePatchStep();
      st.doomed.byStep[stepKey] = round;
      round.patches += 1;
      if (reply.status === 200) {
        round.patchOk += 1;
        assert(
          reply.version === action.version + 1,
          "doomed-patch-version",
          `sent ${action.version}, got ${reply.version ?? -1}`,
        );
        assert(
          reply.name?.[LOCALE] === action.name,
          "doomed-patch-name",
          `got ${reply.name?.[LOCALE] ?? ""}`,
        );
        st.doomed.name = action.name;
        st.doomed.versionBumps += 1;
        return;
      }
      if (reply.status === 404) {
        round.patchGone += 1;
        assert(
          reply.code === "COLLECTION_NOT_FOUND",
          "doomed-patch-404-code",
          `returned ${reply.code ?? ""}`,
        );
        return;
      }
      if (reply.status === 409) {
        round.patchConflict += 1;
        assert(
          reply.code === "VERSION_CONFLICT",
          "doomed-patch-409-code",
          `returned ${reply.code ?? ""}`,
        );
        assert(
          reply.errorVersion === action.version + 1,
          "doomed-patch-409-version",
          `sent ${action.version}, conflict at ${reply.errorVersion ?? -1}`,
        );
        return;
      }
      assert(
        false,
        "doomed-patch-outcome-valid",
        `returned ${reply.status} ${reply.code ?? ""}`,
      );
      return;
    }

    if (action.op === "doomedMemberDelete") {
      const round = st.doomedMember.byStep[stepKey] ?? memberStep();
      st.doomedMember.byStep[stepKey] = round;
      round.deletes += 1;
      if (reply.status === 404) {
        round.deleteNotFound += 1;
        assert(
          reply.code === "COLLECTION_NOT_FOUND",
          "member-delete-404-code",
          `returned ${reply.code ?? ""}`,
        );
        st.doomedMember.deleted = true;
        return;
      }
      assert(
        reply.status === 200,
        "member-delete-200",
        `returned ${reply.status} ${reply.code ?? ""}`,
      );
      round.deleteOk += 1;
      st.doomedMember.deleted = true;
      return;
    }

    if (action.op === "doomedMemberProductAdd") {
      const round = st.doomedMember.byStep[stepKey] ?? memberStep();
      st.doomedMember.byStep[stepKey] = round;
      round.patches += 1;
      if (reply.status === 200) {
        round.patchOk += 1;
        assert(
          reply.version === action.version + 1,
          "member-add-version",
          `sent ${action.version}, got ${reply.version ?? -1}`,
        );
        st.products.bumps.p1 = (st.products.bumps.p1 ?? 0) + 1;
        st.products.deleteRaceOk += 1;
        const current = st.doomedMember.keys ?? s.initial.doomedMemberProductKeys;
        st.doomedMember.keys = current.includes("p1")
          ? [...current]
          : [...current, "p1"];
        st.doomedMember.versionBumps += 1;
        return;
      }
      if (reply.status === 409) {
        round.patchConflict += 1;
        assert(
          reply.code === "VERSION_CONFLICT",
          "member-add-409-code",
          `returned ${reply.code ?? ""}`,
        );
        assert(
          reply.errorVersion === action.version + 1,
          "member-add-409-version",
          `sent ${action.version}, conflict at ${reply.errorVersion ?? -1}`,
        );
        return;
      }
      if (reply.status === 422) {
        round.patchRejected += 1;
        const rejected =
          (reply.code === "PATCH_REJECTED" &&
            reply.problemCodes?.includes("PRODUCT_COLLECTION_NOT_FOUND") ===
              true) ||
          reply.code === "PRODUCT_COLLECTION_NOT_FOUND";
        assert(
          rejected,
          "member-add-rejected-code",
          `returned ${reply.code ?? ""} ${JSON.stringify(reply.problemCodes)}`,
        );
        st.products.deleteRaceRejected += 1;
        return;
      }
      assert(
        false,
        "member-add-outcome-valid",
        `returned ${reply.status} ${reply.code ?? ""}`,
      );
      return;
    }

    if (action.op === "localeEsDelete") {
      const round = st.esRace.byStep[stepKey] ?? esStep();
      st.esRace.byStep[stepKey] = round;
      round.localeDeletes += 1;
      if (reply.status === 404) {
        round.localeDeleteNotFound += 1;
        assert(
          reply.code === "LOCALE_NOT_FOUND",
          "locale-delete-404-code",
          `returned ${reply.code ?? ""}`,
        );
        st.race.esDeleted = true;
        return;
      }
      assert(
        reply.status === 200,
        "locale-delete-200",
        `returned ${reply.status} ${reply.code ?? ""}`,
      );
      round.localeDeleteOk += 1;
      st.race.esDeleted = true;
      return;
    }

    if (action.op === "raceRenameEsAfterDelete") {
      const round = st.esRace.byStep[stepKey] ?? esStep();
      st.esRace.byStep[stepKey] = round;
      round.patches += 1;
      if (reply.status === 200) {
        round.patchOk += 1;
        assert(
          reply.version === action.version + 1,
          "race-es-after-version",
          `sent ${action.version}, got ${reply.version ?? -1}`,
        );
        assert(
          reply.name?.[LOCALE] === s.collections.race.name[LOCALE],
          "race-es-after-fr-preserved",
          `got ${reply.name?.[LOCALE] ?? ""}`,
        );
        st.race.successes += 1;
        st.race.lastEs = action.name;
        return;
      }
      if (reply.status === 409) {
        round.patchConflict += 1;
        assert(
          reply.code === "VERSION_CONFLICT",
          "race-es-after-409-code",
          `returned ${reply.code ?? ""}`,
        );
        assert(
          reply.errorVersion === action.version + 1,
          "race-es-after-409-version",
          `sent ${action.version}, conflict at ${reply.errorVersion ?? -1}`,
        );
        return;
      }
      if (reply.status === 422) {
        round.patchRejected += 1;
        assert(
          reply.code === "PATCH_REJECTED",
          "race-es-after-rejected-code",
          `returned ${reply.code ?? ""}`,
        );
        assert(
          JSON.stringify(reply.problemCodes) ===
            JSON.stringify(EXPECTED_LOCALE_GONE_PROBLEMS),
          "race-es-after-problems",
          `got ${JSON.stringify(reply.problemCodes)}`,
        );
        return;
      }
      assert(
        false,
        "race-es-after-outcome-valid",
        `returned ${reply.status} ${reply.code ?? ""}`,
      );
      return;
    }

    if (action.op === "schemaInvalid") {
      const round = st.schema.byStep[stepKey] ?? schemaStep();
      st.schema.byStep[stepKey] = round;
      round.total += 1;
      assert(
        reply.status === 422,
        "schema-invalid-422",
        `${action.variant} returned ${reply.status}`,
      );
      if (action.variant === "duplicateRefs") {
        assert(
          reply.detail?.includes("more than once") === true,
          "schema-invalid-duplicate-detail",
          `got ${reply.detail ?? ""}`,
        );
      } else {
        assert(
          reply.detail?.includes("not both") === true,
          "schema-invalid-both-detail",
          `got ${reply.detail ?? ""}`,
        );
      }
      round.rejected += 1;
      return;
    }

    assert(
      action.op === "deleteGone",
      "reply-action-known",
      `unknown action ${action.op}`,
    );
    if (reply.status === 200) {
      if (action.target === "doomed") {
        st.doomed.deleted = true;
      } else {
        st.doomedMember.deleted = true;
      }
      return;
    }
    assert(
      reply.status === 404,
      "delete-gone-404",
      `returned ${reply.status} ${reply.code ?? ""}`,
    );
    assert(
      reply.code === "COLLECTION_NOT_FOUND",
      "delete-gone-code",
      `returned ${reply.code ?? ""}`,
    );
    if (action.target === "doomed") {
      st.doomed.deleted = true;
      st.doomed.notFoundAgain += 1;
    } else {
      st.doomedMember.deleted = true;
      st.doomedMember.notFoundAgain += 1;
    }
  },
  check(w) {
    const s = w.snapshots.collections;
    const st = w.state;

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
      s.membership.orphanCount === 0,
      "membership-orphan-count-zero",
      `orphans ${s.membership.orphanCount}`,
    );
    assert(
      s.membership.duplicateCount === 0,
      "membership-duplicate-count-zero",
      `duplicates ${s.membership.duplicateCount}`,
    );

    const expectedMainKeys = (
      st.main.keys ?? s.initial.mainProductKeys
    ).filter((key) => !st.products.deleted.includes(key));
    const expectedRaceKeys = (
      st.race.lastProductKeys ?? s.initial.raceProductKeys
    ).filter((key) => !st.products.deleted.includes(key));

    assert(
      s.collections.main.exists,
      "main-collection-present",
      "main collection missing",
    );
    assert(
      s.collections.main.status === 200,
      "main-collection-status",
      `status ${s.collections.main.status}`,
    );
    assert(
      s.collections.main.version ===
        s.initial.mainVersion + st.main.versionBumps,
      "main-collection-version-exact",
      `route ${s.collections.main.version}, initial ${s.initial.mainVersion}, bumps ${st.main.versionBumps}`,
    );
    assert(
      JSON.stringify(s.collections.main.productKeys) ===
        JSON.stringify(expectedMainKeys),
      "main-collection-products-exact",
      `route ${s.collections.main.productKeys.join(",")}, expected ${expectedMainKeys.join(",")}`,
    );
    assert(
      s.collections.main.name[LOCALE] === (st.main.fr ?? s.initial.mainFr),
      "main-collection-name-exact",
      `route ${s.collections.main.name[LOCALE] ?? ""}`,
    );

    assert(
      s.collections.race.exists,
      "race-collection-present",
      "race collection missing",
    );
    assert(
      s.collections.race.status === 200,
      "race-collection-status",
      `status ${s.collections.race.status}`,
    );
    assert(
      s.collections.race.version ===
        s.initial.raceVersion + st.race.successes,
      "race-collection-version-exact",
      `route ${s.collections.race.version}, initial ${s.initial.raceVersion}, successes ${st.race.successes}`,
    );
    assert(
      JSON.stringify(s.collections.race.productKeys) ===
        JSON.stringify(expectedRaceKeys),
      "race-collection-products-exact",
      `route ${s.collections.race.productKeys.join(",")}, expected ${expectedRaceKeys.join(",")}`,
    );
    assert(
      s.collections.race.name[LOCALE] ===
        (st.race.lastFr ?? s.initial.raceFr),
      "race-collection-fr-exact",
      `route ${s.collections.race.name[LOCALE] ?? ""}`,
    );
    if (st.race.esDeleted) {
      assert(
        s.collections.race.name.es === undefined,
        "race-collection-es-removed",
        `still has es ${s.collections.race.name.es ?? ""}`,
      );
    } else {
      assert(
        s.collections.race.name.es ===
          (st.race.lastEs ?? s.initial.raceEs),
        "race-collection-es-exact",
        `route ${s.collections.race.name.es ?? ""}`,
      );
    }

    const doomed = s.collections.doomed;
    if (st.doomed.deleted) {
      assert(
        !doomed.exists,
        "doomed-collection-absent",
        "doomed collection still readable",
      );
      assert(
        doomed.status === 404 && doomed.code === "COLLECTION_NOT_FOUND",
        "doomed-collection-404-code",
        `status ${doomed.status} code ${doomed.code ?? ""}`,
      );
      assert(
        doomed.membershipCount === 0 && doomed.productKeys.length === 0,
        "doomed-collection-memberships-gone",
        `rows ${doomed.membershipCount}, products ${doomed.productKeys.join(",")}`,
      );
    } else {
      assert(
        doomed.exists && doomed.status === 200,
        "doomed-collection-present",
        "doomed collection missing before delete",
      );
      assert(
        doomed.version ===
          s.initial.doomedVersion + st.doomed.versionBumps,
        "doomed-collection-version",
        `version ${doomed.version}, initial ${s.initial.doomedVersion}, bumps ${st.doomed.versionBumps}`,
      );
      assert(
        JSON.stringify(doomed.productKeys) ===
          JSON.stringify(s.initial.doomedProductKeys),
        "doomed-collection-products",
        `products ${doomed.productKeys.join(",")}`,
      );
      assert(
        doomed.name[LOCALE] ===
          (st.doomed.name ?? s.initial.doomedName),
        "doomed-collection-name",
        `name ${doomed.name[LOCALE] ?? ""}`,
      );
    }

    const member = s.collections.doomedMember;
    if (st.doomedMember.deleted) {
      assert(
        !member.exists,
        "member-collection-absent",
        "member collection still readable",
      );
      assert(
        member.status === 404 && member.code === "COLLECTION_NOT_FOUND",
        "member-collection-404-code",
        `status ${member.status} code ${member.code ?? ""}`,
      );
      assert(
        member.membershipCount === 0 && member.productKeys.length === 0,
        "member-collection-memberships-gone",
        `rows ${member.membershipCount}, products ${member.productKeys.join(",")}`,
      );
    } else {
      assert(
        member.exists && member.status === 200,
        "member-collection-present",
        "member collection missing before delete",
      );
      assert(
        member.version ===
          s.initial.doomedMemberVersion + st.doomedMember.versionBumps,
        "member-collection-version",
        `version ${member.version}, initial ${s.initial.doomedMemberVersion}, bumps ${st.doomedMember.versionBumps}`,
      );
      assert(
        JSON.stringify(member.productKeys) ===
          JSON.stringify(
            st.doomedMember.keys ?? s.initial.doomedMemberProductKeys,
          ),
        "member-collection-products",
        `products ${member.productKeys.join(",")}`,
      );
      assert(
        member.name[LOCALE] === s.initial.doomedMemberName,
        "member-collection-name",
        `name ${member.name[LOCALE] ?? ""}`,
      );
    }

    for (const key of COLLECTION_KEYS) {
      const view = s.collections[key];
      if (!view.exists) {
        continue;
      }
      assert(
        view.membershipCount === view.productKeys.length,
        `${key}-membership-count-exact`,
        `rows ${view.membershipCount}, products ${view.productKeys.length}`,
      );
      assert(
        JSON.stringify(view.membershipKeys) ===
          JSON.stringify(view.productKeys),
        `${key}-membership-order-exact`,
        `rows ${view.membershipKeys.join(",")}, route ${view.productKeys.join(",")}`,
      );
      assert(
        view.orphanCount === 0,
        `${key}-membership-orphans-empty`,
        `orphans ${view.orphanCount}`,
      );
      assert(
        view.duplicateCount === 0,
        `${key}-membership-duplicates-empty`,
        `duplicates ${view.duplicateCount}`,
      );
    }

    const productStatus = (key: ProductKey) =>
      st.products.statuses[key] ?? s.initial.productStatuses[key];
    const productExists = (key: ProductKey) =>
      !st.products.deleted.includes(key);

    const expectedProductCollections: Record<string, string[]> = {};
    for (const key of PRODUCT_KEYS) {
      expectedProductCollections[key] = [];
    }
    for (const collectionKey of COLLECTION_KEYS) {
      for (const productKey of s.collections[collectionKey].membershipKeys) {
        if (expectedProductCollections[productKey]) {
          expectedProductCollections[productKey].push(collectionKey);
        }
      }
    }
    for (const key of PRODUCT_KEYS) {
      const view = s.products[key];
      const deleted = !productExists(key);
      assert(
        view.exists === !deleted,
        "product-existence-exact",
        `p ${key} exists ${view.exists}, expected ${!deleted}`,
      );
      if (deleted) {
        assert(
          view.collectionKeys.length === 0,
          "deleted-product-no-collections",
          `p ${key} collections ${view.collectionKeys.join(",")}`,
        );
      } else {
        assert(
          view.version ===
            s.initial.productVersions[key] +
              (st.products.bumps[key] ?? 0),
          "product-version-exact",
          `p ${key} route ${view.version}, initial ${s.initial.productVersions[key]}, bumps ${st.products.bumps[key] ?? 0}`,
        );
        assert(
          view.status === productStatus(key),
          "product-status-exact",
          `p ${key} route ${view.status ?? ""}, expected ${productStatus(key)}`,
        );
        assert(
          JSON.stringify(view.collectionKeys) ===
            JSON.stringify((expectedProductCollections[key] ?? []).sort()),
          "product-collections-exact",
          `p ${key} route ${view.collectionKeys.join(",")}, expected ${(expectedProductCollections[key] ?? []).sort().join(",")}`,
        );
      }
    }

    assert(
      JSON.stringify(s.listings.main) === JSON.stringify(expectedMainKeys),
      "main-listing-products-exact",
      `listing ${s.listings.main.join(",")}, expected ${expectedMainKeys.join(",")}`,
    );
    const expectedMainPublished = expectedMainKeys.filter(
      (key) => productStatus(key) === "PUBLISHED",
    );
    assert(
      JSON.stringify(s.listings.mainPublished) ===
        JSON.stringify(expectedMainPublished),
      "main-published-listing-exact",
      `listing ${s.listings.mainPublished.join(",")}, expected ${expectedMainPublished.join(",")}`,
    );
    assert(
      JSON.stringify(s.listings.race) === JSON.stringify(expectedRaceKeys),
      "race-listing-products-exact",
      `listing ${s.listings.race.join(",")}, expected ${expectedRaceKeys.join(",")}`,
    );

    assert(
      s.collectionsList.status === 200,
      "collections-list-200",
      `status ${s.collectionsList.status}`,
    );
    const liveKeys = COLLECTION_KEYS.filter(
      (key) => s.collections[key].exists,
    );
    const entries = s.collectionsList.entries;
    assert(
      entries.length === liveKeys.length,
      "collections-list-count",
      `entries ${entries.length}, live ${liveKeys.length}`,
    );
    for (const key of COLLECTION_KEYS) {
      const entry = entries.find((item) => item.key === key);
      if (!s.collections[key].exists) {
        assert(
          entry === undefined,
          "collections-list-omits-deleted",
          `${key} still listed`,
        );
        continue;
      }
      assert(
        entry !== undefined,
        "collections-list-includes-live",
        `${key} missing from list`,
      );
      if (entry) {
        assert(
          entry.version === s.collections[key].version,
          "collections-list-version-exact",
          `${key} list ${entry.version}, get ${s.collections[key].version}`,
        );
        assert(
          JSON.stringify(entry.productKeys) ===
            JSON.stringify(s.collections[key].productKeys),
          "collections-list-products-exact",
          `${key} list ${entry.productKeys.join(",")}, get ${s.collections[key].productKeys.join(",")}`,
        );
        assert(
          JSON.stringify(entry.name) ===
            JSON.stringify(s.collections[key].name),
          "collections-list-name-exact",
          `${key} list ${JSON.stringify(entry.name)}, get ${JSON.stringify(s.collections[key].name)}`,
        );
      }
    }
    const sortedEntries = [...entries].sort((left, right) => {
      const leftName = left.name[LOCALE] ?? "";
      const rightName = right.name[LOCALE] ?? "";
      if (leftName !== rightName) {
        return leftName < rightName ? -1 : 1;
      }
      return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
    });
    assert(
      JSON.stringify(entries.map((item) => item.key)) ===
        JSON.stringify(sortedEntries.map((item) => item.key)),
      "collections-list-order-exact",
      `got ${entries.map((item) => item.key).join(",")}, sorted ${sortedEntries.map((item) => item.key).join(",")}`,
    );

    if (w.step < 15) {
      return;
    }

    const raceRoundValues = Object.values(st.race.byStep);
    assert(
      raceRoundValues.length === 2,
      "race-round-count",
      `rounds ${raceRoundValues.length}`,
    );
    let raceOk = 0;
    let raceConflict = 0;
    for (const round of raceRoundValues) {
      assert(
        round.total === round.ok + round.conflict,
        "race-round-counted",
        JSON.stringify(round),
      );
      assert(
        round.total >= 1 &&
          round.total <= 2 &&
          round.ok === 1 &&
          round.conflict === round.total - 1,
        "race-round-single-winner",
        JSON.stringify(round),
      );
      raceOk += round.ok;
      raceConflict += round.conflict;
    }
    assert(
      raceOk === 2 && raceConflict >= 0 && raceConflict <= 2,
      "race-rounds-exact",
      `ok ${raceOk} conflict ${raceConflict}`,
    );

    const emptyRounds = Object.values(st.empty.byStep);
    assert(
      emptyRounds.length === 1,
      "empty-round-count",
      `rounds ${emptyRounds.length}`,
    );
    for (const round of emptyRounds) {
      assert(
        round.total === round.ok && round.total >= 1 && round.total <= 2,
        "empty-round-outcomes",
        JSON.stringify(round),
      );
    }

    const invalidRounds = Object.values(st.invalid.byStep);
    assert(
      invalidRounds.length === 1,
      "invalid-round-count",
      `rounds ${invalidRounds.length}`,
    );
    for (const round of invalidRounds) {
      assert(
        round.total >= 1 &&
          round.total <= 2 &&
          round.total === round.patchRejected + round.schemaRejected,
        "invalid-round-outcomes",
        JSON.stringify(round),
      );
    }

    assert(
      st.main.reorderOk === 1,
      "main-reorder-occurred",
      `reorder ${st.main.reorderOk}`,
    );
    assert(
      st.main.p4AddOk === 1,
      "main-p4-add-occurred",
      `p4 add ${st.main.p4AddOk}`,
    );
    assert(
      st.main.productChangesOk >= 1 && st.main.productChangesOk <= 2,
      "main-product-changes-bounded",
      `changes ${st.main.productChangesOk}`,
    );
    assert(
      st.main.deleteRaceSetOk <= 1 &&
        st.main.deleteRaceSetRejected <= 1 &&
        !(st.main.deleteRaceSetOk === 1 &&
          st.main.deleteRaceSetRejected === 1),
      "main-delete-race-bounded",
      `ok ${st.main.deleteRaceSetOk} rejected ${st.main.deleteRaceSetRejected}`,
    );
    assert(
      st.main.versionBumps ===
        st.main.reorderOk +
          st.main.productChangesOk +
          st.main.p4AddOk +
          st.main.deleteRaceSetOk,
      "main-version-bumps-exact",
      `bumps ${st.main.versionBumps}, parts ${st.main.reorderOk}+${st.main.productChangesOk}+${st.main.p4AddOk}+${st.main.deleteRaceSetOk}`,
    );

    assert(
      st.products.statusOk === 1,
      "product-status-action-occurred",
      `statusOk ${st.products.statusOk}`,
    );
    assert(
      st.products.p2DeleteOk <= 1,
      "product-p2-delete-bounded",
      `deleteOk ${st.products.p2DeleteOk}`,
    );
    assert(
      (st.products.bumps.p3 ?? 0) <= 1 &&
        (st.products.bumps.p0 ?? 0) <= 1 &&
        (st.products.bumps.p3 ?? 0) + (st.products.bumps.p0 ?? 0) ===
          st.main.productChangesOk,
      "product-change-bumps-exact",
      `p3 ${st.products.bumps.p3 ?? 0}, p0 ${st.products.bumps.p0 ?? 0}, changes ${st.main.productChangesOk}`,
    );
    assert(
      st.products.bumps.p4 === 2,
      "product-p4-version-bumps-exact",
      `bumps ${st.products.bumps.p4 ?? -1}`,
    );
    assert(
      (st.products.bumps.p1 ?? 0) === st.products.deleteRaceOk,
      "product-p1-version-bumps-exact",
      `bumps ${st.products.bumps.p1 ?? 0}, raceOk ${st.products.deleteRaceOk}`,
    );
    assert(
      st.products.deleteRaceOk <= 1 && st.products.deleteRaceRejected <= 1,
      "product-delete-race-bounded",
      `ok ${st.products.deleteRaceOk} rejected ${st.products.deleteRaceRejected}`,
    );

    assert(
      st.doomed.deleted && st.doomedMember.deleted,
      "doomed-collections-deleted-flags",
      `doomed ${st.doomed.deleted} member ${st.doomedMember.deleted}`,
    );

    const doomedRounds = Object.values(st.doomed.byStep);
    for (const round of doomedRounds) {
      assert(
        round.deletes === round.deleteOk + round.deleteNotFound,
        "doomed-delete-counted",
        JSON.stringify(round),
      );
      if (round.deletes > 0) {
        assert(
          round.deleteOk === 1 &&
            round.deleteNotFound === round.deletes - 1,
          "doomed-delete-single-winner",
          JSON.stringify(round),
        );
      }
      assert(
        round.patches ===
          round.patchOk + round.patchGone + round.patchConflict,
        "doomed-patch-counted",
        JSON.stringify(round),
      );
      assert(
        round.patchOk <= 1,
        "doomed-patch-single-winner",
        JSON.stringify(round),
      );
    }
    assert(
      doomedRounds.length === 1,
      "doomed-round-count",
      `rounds ${doomedRounds.length}`,
    );

    const memberRounds = Object.values(st.doomedMember.byStep);
    for (const round of memberRounds) {
      assert(
        round.deletes === round.deleteOk + round.deleteNotFound,
        "member-delete-counted",
        JSON.stringify(round),
      );
      if (round.deletes > 0) {
        assert(
          round.deleteOk === 1 &&
            round.deleteNotFound === round.deletes - 1,
          "member-delete-single-winner",
          JSON.stringify(round),
        );
      }
      assert(
        round.patches ===
          round.patchOk + round.patchRejected + round.patchConflict,
        "member-patch-counted",
        JSON.stringify(round),
      );
      assert(
        round.patchOk <= 1,
        "member-patch-single-winner",
        JSON.stringify(round),
      );
    }
    assert(
      memberRounds.length === 1,
      "member-round-count",
      `rounds ${memberRounds.length}`,
    );

    const esRounds = Object.values(st.esRace.byStep);
    for (const round of esRounds) {
      assert(
        round.localeDeletes ===
          round.localeDeleteOk + round.localeDeleteNotFound,
        "es-locale-delete-counted",
        JSON.stringify(round),
      );
      if (round.localeDeletes > 0) {
        assert(
          round.localeDeleteOk === 1 &&
            round.localeDeleteNotFound === round.localeDeletes - 1,
          "es-locale-delete-single",
          JSON.stringify(round),
        );
      }
      assert(
        round.patches ===
          round.patchOk + round.patchRejected + round.patchConflict,
        "es-patch-counted",
        JSON.stringify(round),
      );
      assert(
        round.patchOk <= 1,
        "es-patch-single-winner",
        JSON.stringify(round),
      );
    }
    assert(
      esRounds.length === 1,
      "es-round-count",
      `rounds ${esRounds.length}`,
    );

    const schemaRounds = Object.values(st.schema.byStep);
    for (const round of schemaRounds) {
      assert(
        round.total >= 1 &&
          round.total <= 2 &&
          round.total === round.rejected,
        "schema-invalid-round",
        JSON.stringify(round),
      );
    }
    assert(
      schemaRounds.length === 1,
      "schema-invalid-round-count",
      `rounds ${schemaRounds.length}`,
    );
  },
});
