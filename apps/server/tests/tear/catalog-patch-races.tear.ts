import type { Choice } from "@anomaly/tear/mbt";

import { testDb } from "../tear/harness";
import { installStubs } from "../tear/stubs";

const { treaty } = await import("@elysia/eden");
const { categoryRouter } = await import("@rechop/server/modules/categories");
const { collectionRouter } = await import("@rechop/server/modules/collections");
const { localeRouter } = await import("@rechop/server/modules/locales");
const { productsRouter } = await import("@rechop/server/modules/products");
const mbt = await import("@anomaly/tear/mbt");
const { choice, host, test } = mbt;
const assert: typeof mbt.assert = mbt.assert;
const { listingDrift, priceListListingDrift, cartKeyDrift } =
  await import("../utils/drift");
const {
  createSessionCookie,
  createTestCategory,
  createTestProducts,
  LOCALE,
  mockStripe,
} = await import("../utils/helper");
const { attributeTable, collectionProductTable, productTable } =
  await import("../../drizzle/schema");
const { eq, inArray } = await import("drizzle-orm");

await mockStripe();
const cookie = await createSessionCookie(testDb);
const headers = { cookie };
const categoryApi = treaty(categoryRouter, { headers });
const collectionApi = treaty(collectionRouter, { headers });
const localeApi = treaty(localeRouter, { headers });
const productApi = treaty(productsRouter, { headers });

type ProductKey = "p0" | "p1" | "p2" | "p3";
type RaceVariant = "a" | "b";

type Act =
  | { op: "patchCatRace"; variant: RaceVariant; version: number }
  | { op: "patchCatInvalid"; version: number }
  | { op: "patchCatDelete"; variant: RaceVariant; version: number }
  | { op: "deleteCatDelete" }
  | {
      op: "setCollectionProducts";
      version: number;
      target: ProductKey[];
    }
  | { op: "deleteProductP2" }
  | {
      op: "editLocaleEsTranslation";
      variant: RaceVariant;
      version: number;
    }
  | { op: "deleteLocaleEs" };

interface Reply {
  code?: string;
  errorVersion?: number;
  esName?: string;
  nameFr?: string;
  problemCodes?: string[];
  problemCount?: number;
  productKeys?: ProductKey[];
  status: number;
  version?: number;
}

interface StepCounts {
  conflict: number;
  ok: number;
  total: number;
}

interface DeletePatchStep {
  deleteNotFound: number;
  deleteOk: number;
  deletes: number;
  patchConflict: number;
  patchGone: number;
  patchOk: number;
  totalPatch: number;
}

interface SetStep {
  deleteNotFound: number;
  deleteOk: number;
  deletes: number;
  setConflict: number;
  setOk: number;
  setRejected: number;
  totalSet: number;
}

interface EditStep {
  deleteNotFound: number;
  deleteOk: number;
  deletes: number;
  editConflict: number;
  editOk: number;
  editRejected: number;
  totalEdit: number;
}

interface State {
  catDelete: {
    byStep: Record<string, DeletePatchStep>;
    successes: number;
    lastVariant: RaceVariant | null;
    deleted: boolean;
  };
  catRace: {
    byStep: Record<string, StepCounts>;
    successes: number;
    lastVariant: RaceVariant | null;
  };
  catValidate: { invalids: number };
  collection: {
    byStep: Record<string, SetStep>;
    successes: number;
    lastTarget: ProductKey[] | null;
    deletedP2: boolean;
  };
  locale: {
    byStep: Record<string, EditStep>;
    successes: number;
    lastVariant: RaceVariant | null;
    lastNameVersion: number | null;
    deleted: boolean;
  };
}

interface Initial {
  catDeleteAttributeCount: number;
  catDeleteName: string;
  catDeleteVersion: number;
  catLocaleEs: string;
  catLocaleFr: string;
  catLocaleVersion: number;
  catRaceAttributeCount: number;
  catRaceName: string;
  catRaceValueCount: number;
  catRaceVersion: number;
  catValidateName: string;
  catValidateVersion: number;
  collectionProductKeys: ProductKey[];
  collectionVersion: number;
}

interface CategorySnap {
  attributeCount: number;
  name: Record<string, string>;
  valueCount: number;
  version: number;
}

interface Snap {
  catDelete: {
    exists: boolean;
    version: number | null;
    name: Record<string, string> | null;
    attributeRows: number;
  };
  catLocale: {
    version: number;
    name: Record<string, string>;
  } | null;
  catRace: CategorySnap | null;
  catValidate: CategorySnap | null;
  collection: {
    version: number;
    productKeys: string[];
    membershipCount: number;
    orphanCount: number;
    listingKeys: string[];
  };
  drifts: {
    listing: string[];
    priceList: { priceListId: string; productId: string }[];
    cartKey: string[];
  };
  initial: Initial;
  localeEs: boolean;
  products: Record<ProductKey, boolean>;
  suffix: string;
}

interface Trial {
  catDeleteId: string;
  catLocaleId: string;
  catRaceId: string;
  catValidateId: string;
  collHandle: string;
  collId: string;
  foreignAttributeId: string;
  foreignValueId: string;
  initial: Initial;
  keyById: Record<string, ProductKey>;
  productIds: Record<ProductKey, string>;
  suffix: string;
}

const PRODUCT_KEYS: ProductKey[] = ["p0", "p1", "p2", "p3"];
const MISSING_ID = "00000000-0000-4000-8000-000000000001";
const EXPECTED_INVALID_CODES = [
  "CATEGORY_ATTRIBUTE_NOT_FOUND",
  "CATEGORY_ATTRIBUTE_NOT_FOUND",
  "CATEGORY_ATTRIBUTE_VALUE_NOT_FOUND",
  "TRANSLATION_NOT_FOUND",
  "TRANSLATION_LOCALE_NOT_FOUND",
];
const LOCALE_WORDS = [
  "alpha",
  "bravo",
  "charlie",
  "delta",
  "echo",
  "foxtrot",
  "golf",
  "hotel",
  "india",
  "juliet",
  "kilo",
  "lima",
  "mike",
  "november",
  "oscar",
  "papa",
];
const PERMUTATIONS: ProductKey[][] = [
  ["p0", "p1", "p3"],
  ["p0", "p3", "p1"],
  ["p1", "p0", "p3"],
  ["p1", "p3", "p0"],
  ["p3", "p0", "p1"],
  ["p3", "p1", "p0"],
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

const problemCodesOf = (value: Record<string, unknown>) => {
  const details = value.details as { problems?: unknown } | undefined;
  const problems = Array.isArray(details?.problems)
    ? (details.problems as { code?: unknown }[])
    : [];
  return problems.flatMap(({ code }) =>
    typeof code === "string" ? [code] : [],
  );
};

const localeEsName = (
  sentVersion: number,
  variant: RaceVariant,
  suffix: string,
) => {
  const index =
    (((sentVersion - 2) % LOCALE_WORDS.length) + LOCALE_WORDS.length) %
    LOCALE_WORDS.length;
  const word = LOCALE_WORDS[index] as string;
  return `locale ${word} ${variant} ${suffix}`;
};

const categorySnap = (
  status: number,
  data:
    | {
        version: number;
        name: Record<string, string>;
        attributes: { values: unknown[] }[];
      }
    | null
    | undefined,
): CategorySnap | null => {
  if (status !== 200 || !data) {
    return null;
  }
  const first = data.attributes[0];
  return {
    version: data.version,
    name: { ...data.name },
    attributeCount: data.attributes.length,
    valueCount: first ? first.values.length : 0,
  };
};

const mappedKeys = (ids: readonly string[], trial: Trial) =>
  ids.map((id) => trial.keyById[id] ?? id);

const initialStepCounts = (): StepCounts => ({ total: 0, ok: 0, conflict: 0 });

const initialDeleteStep = (): DeletePatchStep => ({
  totalPatch: 0,
  patchOk: 0,
  patchConflict: 0,
  patchGone: 0,
  deletes: 0,
  deleteOk: 0,
  deleteNotFound: 0,
});

const initialSetStep = (): SetStep => ({
  totalSet: 0,
  setOk: 0,
  setConflict: 0,
  setRejected: 0,
  deletes: 0,
  deleteOk: 0,
  deleteNotFound: 0,
});

const initialEditStep = (): EditStep => ({
  totalEdit: 0,
  editOk: 0,
  editConflict: 0,
  editRejected: 0,
  deletes: 0,
  deleteOk: 0,
  deleteNotFound: 0,
});

const catalogHost = host<Trial, Act, Reply, Snap>({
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

    const [race, validate, del, localeCat, other] = await Promise.all([
      createTestCategory({
        testDb,
        name: `race base ${suffix}`,
        attributeCount: 1,
        attributeValueCount: 1,
      }),
      createTestCategory({
        testDb,
        name: `valid base ${suffix}`,
      }),
      createTestCategory({
        testDb,
        name: `delete base ${suffix}`,
        attributeCount: 1,
        attributeValueCount: 1,
      }),
      createTestCategory({
        testDb,
        name: `locale base ${suffix}`,
      }),
      createTestCategory({
        testDb,
        name: `foreign base ${suffix}`,
        attributeCount: 1,
        attributeValueCount: 1,
      }),
    ]);

    const initialEsName = `locale es ${suffix}`;
    const addedEs = await categoryApi.categories({ id: localeCat.id }).patch(
      {
        translations: {
          create: [{ locale: "es", name: initialEsName }],
        },
      },
      { headers: { "x-version": localeCat.version } },
    );
    if (addedEs.status !== 200 || !addedEs.data) {
      throw new Error(`could not seed locale translation: ${addedEs.status}`);
    }

    const foreignAttribute = other.attributes[0];
    const foreignValue = foreignAttribute?.values[0];
    if (!(foreignAttribute && foreignValue)) {
      throw new Error("foreign fixture has no attribute value");
    }

    const products = await createTestProducts(testDb, 4);
    const productIds = Object.fromEntries(
      PRODUCT_KEYS.map((key, index) => [key, products[index]?.id as string]),
    ) as Record<ProductKey, string>;
    const keyById = Object.fromEntries(
      PRODUCT_KEYS.map((key) => [productIds[key], key]),
    ) as Record<string, ProductKey>;

    const collHandle = `race-${suffix}`;
    const createdCollection = await collectionApi.collections.post({
      handle: collHandle,
      translations: [{ locale: LOCALE, name: `collection ${suffix}` }],
      productIds: [productIds.p0, productIds.p1],
    });
    if (createdCollection.status !== 201 || !createdCollection.data) {
      throw new Error(
        `could not create fixture collection: ${createdCollection.status}`,
      );
    }

    return {
      suffix,
      catRaceId: race.id,
      catValidateId: validate.id,
      catDeleteId: del.id,
      catLocaleId: localeCat.id,
      foreignAttributeId: foreignAttribute.id,
      foreignValueId: foreignValue.id,
      collId: createdCollection.data.id,
      collHandle,
      productIds,
      keyById,
      initial: {
        catRaceName: `race base ${suffix}`,
        catValidateName: `valid base ${suffix}`,
        catDeleteName: `delete base ${suffix}`,
        catLocaleFr: `locale base ${suffix}`,
        catLocaleEs: initialEsName,
        catRaceVersion: race.version,
        catValidateVersion: validate.version,
        catDeleteVersion: del.version,
        catLocaleVersion: addedEs.data.version,
        collectionVersion: createdCollection.data.version,
        collectionProductKeys: ["p0", "p1"],
        catRaceAttributeCount: race.attributes.length,
        catRaceValueCount: race.attributes[0]?.values.length ?? 0,
        catDeleteAttributeCount: del.attributes.length,
      },
    };
  },
  act: async (trial, action) => {
    switch (action.op) {
      case "patchCatRace": {
        const name = `race ${action.variant} ${trial.suffix}`;
        const { data, error, status } = await categoryApi
          .categories({ id: trial.catRaceId })
          .patch(
            { translations: { update: [{ locale: LOCALE, name }] } },
            { headers: { "x-version": action.version } },
          );
        const value = errorValue(error);
        return {
          status,
          version: data?.version,
          nameFr: data?.name?.[LOCALE],
          code: typeof value.code === "string" ? value.code : undefined,
          errorVersion:
            typeof value.version === "number" ? value.version : undefined,
        };
      }
      case "patchCatInvalid": {
        const { error, status } = await categoryApi
          .categories({ id: trial.catValidateId })
          .patch(
            {
              translations: {
                update: [{ locale: "en", name: "not there" }],
              },
              attributes: {
                update: [
                  {
                    id: trial.foreignAttributeId,
                    translations: {
                      update: [
                        {
                          locale: LOCALE,
                          name: `invalid attr ${trial.suffix}`,
                        },
                      ],
                    },
                  },
                ],
                delete: [MISSING_ID],
              },
              values: {
                create: [
                  {
                    attributeId: trial.foreignAttributeId,
                    translations: [
                      { locale: LOCALE, name: `orphan ${trial.suffix}` },
                    ],
                  },
                ],
                update: [
                  {
                    id: trial.foreignValueId,
                    translations: {
                      update: [
                        {
                          locale: LOCALE,
                          name: `invalid value ${trial.suffix}`,
                        },
                      ],
                    },
                  },
                ],
                delete: [MISSING_ID],
              },
            },
            { headers: { "x-version": action.version } },
          );
        const value = errorValue(error);
        return {
          status,
          code: typeof value.code === "string" ? value.code : undefined,
          problemCodes: problemCodesOf(value),
          problemCount: problemCodesOf(value).length,
        };
      }
      case "patchCatDelete": {
        const name = `delete ${action.variant} ${trial.suffix}`;
        const { data, error, status } = await categoryApi
          .categories({ id: trial.catDeleteId })
          .patch(
            { translations: { update: [{ locale: LOCALE, name }] } },
            { headers: { "x-version": action.version } },
          );
        const value = errorValue(error);
        return {
          status,
          version: data?.version,
          nameFr: data?.name?.[LOCALE],
          code: typeof value.code === "string" ? value.code : undefined,
          errorVersion:
            typeof value.version === "number" ? value.version : undefined,
        };
      }
      case "deleteCatDelete": {
        const { error, status } = await categoryApi
          .categories({ id: trial.catDeleteId })
          .delete();
        const value = errorValue(error);
        return {
          status,
          code: typeof value.code === "string" ? value.code : undefined,
        };
      }
      case "setCollectionProducts": {
        const targetIds = action.target.map((key) => trial.productIds[key]);
        const { data, error, status } = await collectionApi
          .collections({ id: trial.collId })
          .patch(
            { productIds: targetIds },
            { headers: { "x-version": action.version } },
          );
        const value = errorValue(error);
        return {
          status,
          version: data?.version,
          productKeys: data?.productIds
            ? (mappedKeys(data.productIds, trial) as ProductKey[])
            : undefined,
          code: typeof value.code === "string" ? value.code : undefined,
          errorVersion:
            typeof value.version === "number" ? value.version : undefined,
          problemCodes: problemCodesOf(value),
          problemCount: problemCodesOf(value).length,
        };
      }
      case "deleteProductP2": {
        const { error, status } = await productApi
          .products({ id: trial.productIds.p2 })
          .delete();
        const value = errorValue(error);
        return {
          status,
          code: typeof value.code === "string" ? value.code : undefined,
        };
      }
      case "editLocaleEsTranslation": {
        const name = localeEsName(action.version, action.variant, trial.suffix);
        const { data, error, status } = await categoryApi
          .categories({ id: trial.catLocaleId })
          .patch(
            {
              translations: {
                update: [{ locale: "es", name }],
              },
            },
            { headers: { "x-version": action.version } },
          );
        const value = errorValue(error);
        return {
          status,
          version: data?.version,
          nameFr: data?.name?.[LOCALE],
          esName: data?.name?.es,
          code: typeof value.code === "string" ? value.code : undefined,
          errorVersion:
            typeof value.version === "number" ? value.version : undefined,
          problemCodes: problemCodesOf(value),
          problemCount: problemCodesOf(value).length,
        };
      }
      case "deleteLocaleEs": {
        const { error, status } = await localeApi
          .locales({ code: "es" })
          .delete();
        const value = errorValue(error);
        return {
          status,
          code: typeof value.code === "string" ? value.code : undefined,
        };
      }
    }
  },
  observe: async (trial) => {
    const [
      raceRes,
      validateRes,
      deleteRes,
      localeRes,
      localesRes,
      collectionRes,
      listingRes,
    ] = await Promise.all([
      categoryApi.categories({ id: trial.catRaceId }).get(),
      categoryApi.categories({ id: trial.catValidateId }).get(),
      categoryApi.categories({ id: trial.catDeleteId }).get(),
      categoryApi.categories({ id: trial.catLocaleId }).get(),
      localeApi.locales.get(),
      collectionApi.collections({ id: trial.collId }).get(),
      productApi.products.get({
        query: { locale: LOCALE, collection: trial.collHandle },
      }),
    ]);

    const productIds = PRODUCT_KEYS.map((key) => trial.productIds[key]);
    const [
      productRows,
      memberships,
      catDeleteAttributeRows,
      listingD,
      priceListD,
      cartKeyD,
    ] = await Promise.all([
      testDb.db
        .select({ id: productTable.id })
        .from(productTable)
        .where(inArray(productTable.id, productIds)),
      testDb.db
        .select({ productId: collectionProductTable.productId })
        .from(collectionProductTable)
        .where(eq(collectionProductTable.collectionId, trial.collId)),
      testDb.db.$count(
        attributeTable,
        eq(attributeTable.categoryId, trial.catDeleteId),
      ),
      listingDrift(testDb),
      priceListListingDrift(testDb),
      cartKeyDrift(testDb),
    ]);

    const existing = new Set(productRows.map(({ id }) => id));
    const products = Object.fromEntries(
      PRODUCT_KEYS.map((key) => [key, existing.has(trial.productIds[key])]),
    ) as Record<ProductKey, boolean>;
    const membershipsRows = memberships ?? [];
    const orphanCount = membershipsRows.filter(
      ({ productId }) => !existing.has(productId),
    ).length;

    const deleteData =
      deleteRes.status === 200 && deleteRes.data ? deleteRes.data : null;
    const name = deleteRes.data?.name;
    const listingData = listingRes.data ?? [];

    return {
      suffix: trial.suffix,
      initial: trial.initial,
      catRace: categorySnap(raceRes.status, raceRes.data),
      catValidate: categorySnap(validateRes.status, validateRes.data),
      catDelete: {
        exists: deleteData !== null,
        version: deleteData?.version ?? null,
        name: name ? { ...name } : null,
        attributeRows: catDeleteAttributeRows,
      },
      catLocale:
        localeRes.status === 200 && localeRes.data
          ? {
              version: localeRes.data.version,
              name: { ...localeRes.data.name },
            }
          : null,
      localeEs: (localesRes.data ?? []).some(({ code }) => code === "es"),
      collection: {
        version: collectionRes.data?.version ?? -1,
        productKeys: collectionRes.data
          ? mappedKeys(collectionRes.data.productIds, trial)
          : [],
        membershipCount: membershipsRows.length,
        orphanCount,
        listingKeys: mappedKeys(
          listingData.map(({ id }) => id),
          trial,
        ),
      },
      products,
      drifts: {
        listing: listingD,
        priceList: priceListD,
        cartKey: cartKeyD,
      },
    };
  },
  close: () => undefined,
});

const collectionTargets = (current: readonly string[]) =>
  PERMUTATIONS.filter((target) => target.join(",") !== current.join(",")).slice(
    0,
    2,
  );

export default test<Act, State, { catalog: typeof catalogHost }>({
  id: "catalog-patch-races",
  description:
    "Concurrent category PATCH, PATCH validation, collection membership edits and locale translation edits/deletes stay serialized, exact and drift-free.",
  maxSteps: 18,
  concurrency: 2,
  hosts: { catalog: catalogHost },
  state: () => ({
    catRace: { byStep: {}, successes: 0, lastVariant: null },
    catValidate: { invalids: 0 },
    catDelete: {
      byStep: {},
      successes: 0,
      lastVariant: null,
      deleted: false,
    },
    collection: {
      byStep: {},
      successes: 0,
      lastTarget: null,
      deletedP2: false,
    },
    locale: {
      byStep: {},
      successes: 0,
      lastVariant: null,
      lastNameVersion: null,
      deleted: false,
    },
  }),
  choices(w): Choice<Act>[] {
    const s = w.snapshots.catalog;
    const step = Math.max(w.step, 1);
    const phase = (step - 1) % 4;
    const actions: Choice<Act>[] = [];

    if (phase === 0) {
      const version = s.catRace?.version ?? s.initial.catRaceVersion;
      actions.push(choice<Act>({ op: "patchCatRace", variant: "a", version }));
      actions.push(choice<Act>({ op: "patchCatRace", variant: "b", version }));
    } else if (phase === 1) {
      actions.push(
        choice<Act>({
          op: "patchCatInvalid",
          version: s.catValidate?.version ?? s.initial.catValidateVersion,
        }),
      );
      if (s.catDelete.exists) {
        const version = s.catDelete.version ?? s.initial.catDeleteVersion;
        actions.push(
          choice<Act>({ op: "patchCatDelete", variant: "a", version }),
        );
        actions.push(
          choice<Act>({ op: "patchCatDelete", variant: "b", version }),
        );
        actions.push(choice<Act>({ op: "deleteCatDelete" }));
      }
    } else if (phase === 2) {
      const version = s.collection.version;
      for (const target of collectionTargets(s.collection.productKeys)) {
        actions.push(
          choice<Act>({ op: "setCollectionProducts", version, target }),
        );
      }
      if (s.products.p2) {
        if (!s.collection.productKeys.includes("p2")) {
          actions.push(
            choice<Act>({
              op: "setCollectionProducts",
              version,
              target: ["p0", "p1", "p2"],
            }),
          );
        }
        actions.push(choice<Act>({ op: "deleteProductP2" }));
      }
    } else {
      if (s.localeEs && s.catLocale?.name.es !== undefined) {
        const version = s.catLocale.version;
        actions.push(
          choice<Act>({
            op: "editLocaleEsTranslation",
            variant: "a",
            version,
          }),
        );
        actions.push(
          choice<Act>({
            op: "editLocaleEsTranslation",
            variant: "b",
            version,
          }),
        );
      }
      if (s.localeEs) {
        actions.push(choice<Act>({ op: "deleteLocaleEs" }));
      }
    }

    if (actions.length === 0) {
      const version = s.catRace?.version ?? s.initial.catRaceVersion;
      actions.push(choice<Act>({ op: "patchCatRace", variant: "a", version }));
      actions.push(choice<Act>({ op: "patchCatRace", variant: "b", version }));
    }
    return actions;
  },
  act(w, action) {
    w.hosts.catalog.send(action);
  },
  reply(w, sent, raw) {
    const reply = raw as Reply;
    const action = sent.action as Act;
    const suffix = w.apps.catalog.suffix;
    const stepKey = String(sent.step);

    if (action.op === "patchCatRace") {
      const round = w.state.catRace.byStep[stepKey] ?? initialStepCounts();
      w.state.catRace.byStep[stepKey] = round;
      round.total += 1;
      if (reply.status === 200) {
        round.ok += 1;
        w.state.catRace.successes += 1;
        w.state.catRace.lastVariant = action.variant;
        assert(
          reply.version === action.version + 1,
          "cat-race-patch-version-bumped-once",
          `sent ${action.version}, got ${reply.version ?? -1}`,
        );
        assert(
          reply.nameFr === `race ${action.variant} ${suffix}`,
          "cat-race-patch-name-applied",
          `expected race ${action.variant} ${suffix}, got ${reply.nameFr ?? ""}`,
        );
        return;
      }
      if (reply.status === 409) {
        round.conflict += 1;
        assert(
          reply.code === "VERSION_CONFLICT",
          "cat-race-patch-409-version-conflict",
          `patch returned 409 ${reply.code ?? ""}`,
        );
        assert(
          reply.errorVersion === action.version + 1,
          "cat-race-patch-409-current-version",
          `sent ${action.version}, conflict at ${reply.errorVersion ?? -1}`,
        );
        return;
      }
      assert(
        false,
        "cat-race-patch-outcome-valid",
        `patch returned ${reply.status} ${reply.code ?? ""}`,
      );
      return;
    }

    if (action.op === "patchCatInvalid") {
      w.state.catValidate.invalids += 1;
      assert(
        reply.status === 422,
        "invalid-patch-422-status",
        `invalid patch returned ${reply.status}`,
      );
      assert(
        reply.code === "PATCH_REJECTED",
        "invalid-patch-422-code",
        `invalid patch returned ${reply.code ?? ""}`,
      );
      assert(
        reply.problemCount === EXPECTED_INVALID_CODES.length,
        "invalid-patch-422-problem-count",
        `expected ${EXPECTED_INVALID_CODES.length} problems, got ${reply.problemCount ?? -1}`,
      );
      assert(
        JSON.stringify(reply.problemCodes) ===
          JSON.stringify(EXPECTED_INVALID_CODES),
        "invalid-patch-lists-every-problem",
        `problems ${JSON.stringify(reply.problemCodes)}`,
      );
      return;
    }

    if (action.op === "patchCatDelete") {
      const round = w.state.catDelete.byStep[stepKey] ?? initialDeleteStep();
      w.state.catDelete.byStep[stepKey] = round;
      round.totalPatch += 1;
      if (reply.status === 200) {
        round.patchOk += 1;
        w.state.catDelete.successes += 1;
        w.state.catDelete.lastVariant = action.variant;
        assert(
          reply.version === action.version + 1,
          "cat-delete-patch-version-bumped-once",
          `sent ${action.version}, got ${reply.version ?? -1}`,
        );
        assert(
          reply.nameFr === `delete ${action.variant} ${suffix}`,
          "cat-delete-patch-name-applied",
          `got ${reply.nameFr ?? ""}`,
        );
        return;
      }
      if (reply.status === 409) {
        round.patchConflict += 1;
        assert(
          reply.code === "VERSION_CONFLICT",
          "cat-delete-patch-409-version-conflict",
          `patch returned 409 ${reply.code ?? ""}`,
        );
        assert(
          reply.errorVersion === action.version + 1,
          "cat-delete-patch-409-current-version",
          `sent ${action.version}, conflict at ${reply.errorVersion ?? -1}`,
        );
        return;
      }
      if (reply.status === 404) {
        round.patchGone += 1;
        assert(
          reply.code === "CATEGORY_NOT_FOUND",
          "cat-delete-patch-404-not-found",
          `patch returned 404 ${reply.code ?? ""}`,
        );
        return;
      }
      assert(
        false,
        "cat-delete-patch-outcome-valid",
        `patch returned ${reply.status} ${reply.code ?? ""}`,
      );
      return;
    }

    if (action.op === "deleteCatDelete") {
      const round = w.state.catDelete.byStep[stepKey] ?? initialDeleteStep();
      w.state.catDelete.byStep[stepKey] = round;
      round.deletes += 1;
      if (reply.status === 200) {
        round.deleteOk += 1;
        w.state.catDelete.deleted = true;
        return;
      }
      if (reply.status === 404) {
        round.deleteNotFound += 1;
        assert(
          reply.code === "CATEGORY_NOT_FOUND",
          "cat-delete-delete-404-not-found",
          `delete returned 404 ${reply.code ?? ""}`,
        );
        return;
      }
      assert(
        false,
        "cat-delete-delete-outcome-valid",
        `delete returned ${reply.status} ${reply.code ?? ""}`,
      );
      return;
    }

    if (action.op === "setCollectionProducts") {
      const round = w.state.collection.byStep[stepKey] ?? initialSetStep();
      w.state.collection.byStep[stepKey] = round;
      round.totalSet += 1;
      if (reply.status === 200) {
        round.setOk += 1;
        w.state.collection.successes += 1;
        w.state.collection.lastTarget = [...action.target];
        assert(
          reply.version === action.version + 1,
          "collection-patch-version-bumped-once",
          `sent ${action.version}, got ${reply.version ?? -1}`,
        );
        assert(
          JSON.stringify(reply.productKeys) === JSON.stringify(action.target),
          "collection-patch-returns-target-order",
          `expected ${action.target.join(",")}, got ${(reply.productKeys ?? []).join(",")}`,
        );
        return;
      }
      if (reply.status === 409) {
        round.setConflict += 1;
        assert(
          reply.code === "VERSION_CONFLICT",
          "collection-patch-409-version-conflict",
          `patch returned 409 ${reply.code ?? ""}`,
        );
        assert(
          reply.errorVersion === action.version + 1,
          "collection-patch-409-current-version",
          `sent ${action.version}, conflict at ${reply.errorVersion ?? -1}`,
        );
        return;
      }
      if (reply.status === 422) {
        round.setRejected += 1;
        assert(
          reply.code === "PATCH_REJECTED",
          "collection-patch-422-code",
          `patch returned 422 ${reply.code ?? ""}`,
        );
        assert(
          reply.problemCodes?.includes("COLLECTION_PRODUCT_NOT_FOUND") === true,
          "collection-patch-422-missing-product",
          `problems ${JSON.stringify(reply.problemCodes)}`,
        );
        return;
      }
      assert(
        false,
        "collection-patch-outcome-valid",
        `patch returned ${reply.status} ${reply.code ?? ""}`,
      );
      return;
    }

    if (action.op === "deleteProductP2") {
      const round = w.state.collection.byStep[stepKey] ?? initialSetStep();
      w.state.collection.byStep[stepKey] = round;
      round.deletes += 1;
      if (reply.status === 200) {
        round.deleteOk += 1;
        w.state.collection.deletedP2 = true;
        return;
      }
      if (reply.status === 404) {
        round.deleteNotFound += 1;
        assert(
          reply.code === "PRODUCT_NOT_FOUND",
          "product-delete-404-not-found",
          `delete returned 404 ${reply.code ?? ""}`,
        );
        return;
      }
      assert(
        false,
        "product-delete-outcome-valid",
        `delete returned ${reply.status} ${reply.code ?? ""}`,
      );
      return;
    }

    if (action.op === "editLocaleEsTranslation") {
      const round = w.state.locale.byStep[stepKey] ?? initialEditStep();
      w.state.locale.byStep[stepKey] = round;
      round.totalEdit += 1;
      if (reply.status === 200) {
        round.editOk += 1;
        w.state.locale.successes += 1;
        w.state.locale.lastVariant = action.variant;
        w.state.locale.lastNameVersion = action.version;
        assert(
          reply.version === action.version + 1,
          "locale-edit-version-bumped-once",
          `sent ${action.version}, got ${reply.version ?? -1}`,
        );
        assert(
          reply.esName === localeEsName(action.version, action.variant, suffix),
          "locale-edit-translation-applied",
          `expected ${localeEsName(action.version, action.variant, suffix)}, got ${reply.esName ?? ""}`,
        );
        assert(
          reply.nameFr === w.apps.catalog.initial.catLocaleFr,
          "locale-edit-fr-translation-preserved",
          `got ${reply.nameFr ?? ""}`,
        );
        return;
      }
      if (reply.status === 409) {
        round.editConflict += 1;
        assert(
          reply.code === "VERSION_CONFLICT",
          "locale-edit-409-version-conflict",
          `edit returned 409 ${reply.code ?? ""}`,
        );
        assert(
          reply.errorVersion === action.version + 1,
          "locale-edit-409-current-version",
          `sent ${action.version}, conflict at ${reply.errorVersion ?? -1}`,
        );
        return;
      }
      if (reply.status === 422) {
        round.editRejected += 1;
        assert(
          reply.code === "PATCH_REJECTED",
          "locale-edit-422-code",
          `edit returned 422 ${reply.code ?? ""}`,
        );
        assert(
          reply.problemCodes?.includes("TRANSLATION_NOT_FOUND") === true,
          "locale-edit-422-translation-missing",
          `problems ${JSON.stringify(reply.problemCodes)}`,
        );
        return;
      }
      assert(
        false,
        "locale-edit-outcome-valid",
        `edit returned ${reply.status} ${reply.code ?? ""}`,
      );
      return;
    }

    const round = w.state.locale.byStep[stepKey] ?? initialEditStep();
    w.state.locale.byStep[stepKey] = round;
    round.deletes += 1;
    if (reply.status === 200) {
      round.deleteOk += 1;
      w.state.locale.deleted = true;
      return;
    }
    if (reply.status === 404) {
      round.deleteNotFound += 1;
      assert(
        reply.code === "LOCALE_NOT_FOUND",
        "locale-delete-404-not-found",
        `delete returned 404 ${reply.code ?? ""}`,
      );
      return;
    }
    assert(
      false,
      "locale-delete-outcome-valid",
      `delete returned ${reply.status} ${reply.code ?? ""}`,
    );
  },
  check(w) {
    const s = w.snapshots.catalog;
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

    assert(s.catRace !== null, "cat-race-present", "race category missing");
    if (s.catRace) {
      assert(
        s.catRace.version === s.initial.catRaceVersion + st.catRace.successes,
        "cat-race-version-exact",
        `route ${s.catRace.version}, initial ${s.initial.catRaceVersion}, successes ${st.catRace.successes}`,
      );
      const expectedName = st.catRace.lastVariant
        ? `race ${st.catRace.lastVariant} ${s.suffix}`
        : s.initial.catRaceName;
      assert(
        s.catRace.name[LOCALE] === expectedName,
        "cat-race-name-matches-winner",
        `route ${s.catRace.name[LOCALE] ?? ""}, expected ${expectedName}`,
      );
      assert(
        s.catRace.attributeCount === s.initial.catRaceAttributeCount,
        "cat-race-attributes-preserved",
        `attributes ${s.catRace.attributeCount}`,
      );
      assert(
        s.catRace.valueCount === s.initial.catRaceValueCount,
        "cat-race-values-preserved",
        `values ${s.catRace.valueCount}`,
      );
    }

    assert(
      s.catValidate !== null,
      "cat-validate-present",
      "validation category missing",
    );
    if (s.catValidate) {
      assert(
        s.catValidate.version === s.initial.catValidateVersion,
        "cat-validate-version-unchanged",
        `version ${s.catValidate.version}`,
      );
      assert(
        s.catValidate.name[LOCALE] === s.initial.catValidateName,
        "cat-validate-name-unchanged",
        `name ${s.catValidate.name[LOCALE] ?? ""}`,
      );
      assert(
        s.catValidate.attributeCount === 0,
        "cat-validate-attributes-unchanged",
        `attributes ${s.catValidate.attributeCount}`,
      );
    }

    assert(
      s.catDelete.attributeRows ===
        (s.catDelete.exists ? s.initial.catDeleteAttributeCount : 0),
      "cat-delete-attributes-cascade",
      `rows ${s.catDelete.attributeRows}, exists ${s.catDelete.exists}`,
    );
    if (st.catDelete.deleted) {
      assert(
        !s.catDelete.exists,
        "cat-delete-absent-after-delete",
        "deleted category is still readable",
      );
    } else {
      assert(
        s.catDelete.exists,
        "cat-delete-present-without-delete",
        "category vanished without a successful delete",
      );
      if (s.catDelete.exists) {
        assert(
          s.catDelete.version ===
            s.initial.catDeleteVersion + st.catDelete.successes,
          "cat-delete-version-exact",
          `route ${s.catDelete.version ?? -1}, initial ${s.initial.catDeleteVersion}, successes ${st.catDelete.successes}`,
        );
        const expectedName = st.catDelete.lastVariant
          ? `delete ${st.catDelete.lastVariant} ${s.suffix}`
          : s.initial.catDeleteName;
        assert(
          s.catDelete.name?.[LOCALE] === expectedName,
          "cat-delete-name-matches-winner",
          `route ${s.catDelete.name?.[LOCALE] ?? ""}, expected ${expectedName}`,
        );
      }
    }

    assert(
      s.catLocale !== null,
      "cat-locale-present",
      "locale category missing",
    );
    if (s.catLocale) {
      assert(
        s.catLocale.name[LOCALE] === s.initial.catLocaleFr,
        "cat-locale-fr-preserved",
        `fr ${s.catLocale.name[LOCALE] ?? ""}`,
      );
      assert(
        s.catLocale.version ===
          s.initial.catLocaleVersion + st.locale.successes,
        "cat-locale-version-exact",
        `route ${s.catLocale.version}, initial ${s.initial.catLocaleVersion}, successes ${st.locale.successes}`,
      );
      if (s.localeEs) {
        const expectedEs =
          st.locale.lastVariant !== null && st.locale.lastNameVersion !== null
            ? localeEsName(
                st.locale.lastNameVersion,
                st.locale.lastVariant,
                s.suffix,
              )
            : s.initial.catLocaleEs;
        assert(
          s.catLocale.name.es === expectedEs,
          "cat-locale-es-translation-exact",
          `route ${s.catLocale.name.es ?? ""}, expected ${expectedEs}`,
        );
      } else {
        assert(
          s.catLocale.name.es === undefined,
          "cat-locale-es-translation-removed",
          `still has es ${s.catLocale.name.es ?? ""}`,
        );
      }
    }
    assert(
      s.localeEs === !st.locale.deleted,
      "locale-es-presence-exact",
      `locale exists ${s.localeEs}, deleted flag ${st.locale.deleted}`,
    );

    assert(
      s.collection.version ===
        s.initial.collectionVersion + st.collection.successes,
      "collection-version-exact",
      `route ${s.collection.version}, initial ${s.initial.collectionVersion}, successes ${st.collection.successes}`,
    );
    const expectedPrefix =
      st.collection.lastTarget ?? s.initial.collectionProductKeys;
    const expectedKeys = expectedPrefix.filter((key) => s.products[key]);
    assert(
      s.collection.productKeys.join(",") === expectedKeys.join(","),
      "collection-products-match-last-write",
      `route ${s.collection.productKeys.join(",")}, expected ${expectedKeys.join(",")}`,
    );
    assert(
      s.collection.membershipCount === s.collection.productKeys.length,
      "collection-membership-count-exact",
      `rows ${s.collection.membershipCount}, products ${s.collection.productKeys.length}`,
    );
    assert(
      s.collection.orphanCount === 0,
      "collection-orphan-memberships-empty",
      `orphans ${s.collection.orphanCount}`,
    );
    assert(
      s.collection.listingKeys.join(",") === s.collection.productKeys.join(","),
      "product-listing-matches-collection",
      `listing ${s.collection.listingKeys.join(",")}, collection ${s.collection.productKeys.join(",")}`,
    );
    assert(
      s.products.p0 && s.products.p1 && s.products.p3,
      "products-kept-present",
      "a product not targeted for deletion is missing",
    );
    assert(
      s.products.p2 === !st.collection.deletedP2,
      "product-delete-state-exact",
      `p2 exists ${s.products.p2}, deleted flag ${st.collection.deletedP2}`,
    );
    if (st.collection.deletedP2) {
      assert(
        !s.collection.productKeys.includes("p2"),
        "deleted-product-not-listed-in-collection",
        `p2 still in ${s.collection.productKeys.join(",")}`,
      );
    }

    for (const round of Object.values(st.catRace.byStep)) {
      assert(
        round.total === round.ok + round.conflict,
        "cat-race-round-outcomes-counted",
        JSON.stringify(round),
      );
      assert(
        round.ok === 1 && round.conflict === round.total - 1,
        "cat-race-round-single-winner",
        JSON.stringify(round),
      );
    }

    for (const round of Object.values(st.catDelete.byStep)) {
      assert(
        round.totalPatch ===
          round.patchOk + round.patchConflict + round.patchGone,
        "cat-delete-round-patch-outcomes-counted",
        JSON.stringify(round),
      );
      assert(
        round.deletes === round.deleteOk + round.deleteNotFound,
        "cat-delete-round-delete-outcomes-counted",
        JSON.stringify(round),
      );
      if (round.deletes > 0) {
        assert(
          round.deleteOk === 1,
          "cat-delete-round-single-delete-winner",
          JSON.stringify(round),
        );
        const serialized =
          (round.patchGone === round.totalPatch &&
            round.patchOk === 0 &&
            round.patchConflict === 0) ||
          (round.patchGone === 0 &&
            round.patchOk === (round.totalPatch > 0 ? 1 : 0) &&
            round.patchConflict ===
              round.totalPatch - (round.totalPatch > 0 ? 1 : 0));
        assert(
          serialized,
          "cat-delete-round-patch-serialized",
          JSON.stringify(round),
        );
      } else if (round.totalPatch > 0) {
        assert(
          round.patchOk === 1 &&
            round.patchConflict === round.totalPatch - 1 &&
            round.patchGone === 0,
          "cat-delete-round-patch-single-winner",
          JSON.stringify(round),
        );
      }
    }

    for (const round of Object.values(st.collection.byStep)) {
      assert(
        round.totalSet === round.setOk + round.setConflict + round.setRejected,
        "collection-round-set-outcomes-counted",
        JSON.stringify(round),
      );
      assert(
        round.deletes === round.deleteOk + round.deleteNotFound,
        "collection-round-delete-outcomes-counted",
        JSON.stringify(round),
      );
      if (round.deletes > 0) {
        assert(
          round.deleteOk === 1,
          "collection-round-single-delete-winner",
          JSON.stringify(round),
        );
        if (round.totalSet === 1) {
          const resolved =
            (round.setOk === 1 &&
              round.setConflict === 0 &&
              round.setRejected === 0) ||
            (round.setOk === 0 &&
              round.setConflict === 0 &&
              round.setRejected === 1);
          assert(
            resolved,
            "collection-round-set-with-delete-resolved",
            JSON.stringify(round),
          );
        }
      } else if (round.totalSet > 0) {
        assert(
          round.setOk === 1 &&
            round.setConflict === round.totalSet - 1 &&
            round.setRejected === 0,
          "collection-round-set-single-winner",
          JSON.stringify(round),
        );
      }
    }

    for (const round of Object.values(st.locale.byStep)) {
      assert(
        round.totalEdit ===
          round.editOk + round.editConflict + round.editRejected,
        "locale-round-edit-outcomes-counted",
        JSON.stringify(round),
      );
      assert(
        round.deletes === round.deleteOk + round.deleteNotFound,
        "locale-round-delete-outcomes-counted",
        JSON.stringify(round),
      );
      if (round.deletes > 0) {
        assert(
          round.deleteOk === 1,
          "locale-round-single-delete-winner",
          JSON.stringify(round),
        );
        if (round.totalEdit === 1) {
          const resolved =
            (round.editOk === 1 &&
              round.editConflict === 0 &&
              round.editRejected === 0) ||
            (round.editOk === 0 &&
              round.editConflict === 0 &&
              round.editRejected === 1);
          assert(
            resolved,
            "locale-round-edit-with-delete-resolved",
            JSON.stringify(round),
          );
        }
      } else if (round.totalEdit > 0) {
        assert(
          round.editOk === 1 &&
            round.editConflict === round.totalEdit - 1 &&
            round.editRejected === 0,
          "locale-round-edit-single-winner",
          JSON.stringify(round),
        );
      }
    }
  },
});
