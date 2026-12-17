import type { Choice } from "@anomaly/tear/mbt";

import { testDb } from "../tear/harness";
import { installStubs } from "../tear/stubs";

const { treaty } = await import("@elysia/eden");
const { categoryRouter } = await import("@rechop/server/modules/categories");
const { localeRouter } = await import("@rechop/server/modules/locales");
const { productsRouter } = await import("@rechop/server/modules/products");
const { storeRouter } = await import("@rechop/server/modules/stores");
const { spiceWorldStoreId } = await import("../tear/harness");
const mbt = await import("@anomaly/tear/mbt");
const { choice, host, test } = mbt;
const assert: typeof mbt.assert = mbt.assert;
const {
  cartKeyDrift,
  levelDrift,
  listingDrift,
  priceListListingDrift,
} = await import("../utils/drift");
const {
  createMember,
  createSessionCookie,
  createTestCategory,
  file,
  LOCALE,
  mockStripe,
  mockUtapi,
  ownStock,
  translated,
} = await import("../utils/helper");
const {
  attributeTable,
  attributeTranslationTable,
  attributeValueTable,
  attributeValueToProductVariantTable,
  attributeValueTranslationTable,
  categoryTable,
  categoryTranslationTable,
  imageTable,
} = await import("../../drizzle/schema");
const { inArray, or } = await import("drizzle-orm");

await mockStripe();
await mockUtapi();
const cookie = await createSessionCookie(testDb);
const headers = { cookie };
const categoryApi = treaty(categoryRouter, { headers });
const localeApi = treaty(localeRouter, { headers });
const productApi = treaty(productsRouter, { headers });
const shopApi = treaty(storeRouter).stores({ storeId: spiceWorldStoreId });
const foreignMember = await createMember(testDb);
if (!foreignMember.organizationId) {
  throw new Error("foreign merchant has no organization");
}
const foreignOrg = foreignMember.organizationId;
const cuminPath = `${import.meta.dir}/../public/cumin.webp`;
const curcumaPath = `${import.meta.dir}/../public/curcuma.jpg`;

type FixtureKey =
  | "catA"
  | "catB"
  | "catC"
  | "catE"
  | "catLocale"
  | "created";
type FixtureViewKey = Exclude<FixtureKey, "created">;

interface RawCategory {
  attributes: {
    id: string;
    name: Record<string, string>;
    values: { id: string; value: Record<string, string> }[];
  }[];
  id: string;
  image: {
    id: string;
    keyLarge: string;
    keyMedium: string;
    keyThumb: string;
    position: number;
    urlLarge: string;
    urlMedium: string;
    urlThumb: string;
  };
  name: Record<string, string>;
  version: number;
}

interface View {
  attributes: {
    id: string;
    name: Record<string, string>;
    values: { id: string; value: Record<string, string> }[];
  }[];
  image: {
    id: string;
    keyLarge: string;
    keyMedium: string;
    keyThumb: string;
    position: number;
    urlLarge: string;
    urlMedium: string;
    urlThumb: string;
  };
  name: Record<string, string>;
  version: number;
}

const sortedMap = (map: Record<string, string>) =>
  Object.fromEntries(
    Object.entries(map).sort(([left], [right]) => left.localeCompare(right)),
  );

const viewOf = (data: RawCategory): View => ({
  version: data.version,
  name: sortedMap(data.name),
  image: {
    id: data.image.id,
    position: data.image.position,
    keyThumb: data.image.keyThumb,
    keyMedium: data.image.keyMedium,
    keyLarge: data.image.keyLarge,
    urlThumb: data.image.urlThumb,
    urlMedium: data.image.urlMedium,
    urlLarge: data.image.urlLarge,
  },
  attributes: data.attributes
    .map((attribute) => ({
      id: attribute.id,
      name: sortedMap(attribute.name),
      values: attribute.values
        .map((value) => ({
          id: value.id,
          value: sortedMap(value.value),
        }))
        .toSorted((left, right) => left.id.localeCompare(right.id)),
    }))
    .toSorted((left, right) => left.id.localeCompare(right.id)),
});

interface ApiReply {
  code?: string;
  errorVersion?: number;
  field?: string;
  ids?: string[];
  problemCodes?: string[];
  problemCount?: number;
  property?: string;
  status: number;
  view?: View;
}

interface Reply {
  attrDelete?: ApiReply;
  catCAttr?: ApiReply;
  catCDelete?: ApiReply;
  code?: string;
  create?: ApiReply[];
  createdListMatches?: boolean;
  deleteB?: ApiReply;
  deleteC?: ApiReply[];
  deleteProduct?: ApiReply;
  duplicateFr?: ApiReply;
  duplicateName?: ApiReply;
  image?: ApiReply;
  invalidMalformed?: ApiReply;
  invalidRefs?: ApiReply;
  lastValue?: ApiReply;
  lifecycle?: ApiReply[];
  name?: string;
  patchB?: ApiReply;
  probes?: {
    getB: { code?: string; status: number };
    getC: { code?: string; status: number };
    listB: number;
    listC: number;
    shopBLength: number;
    shopBStatus: number;
  };
  race?: ApiReply[];
  skipped?: boolean;
  status?: number;
  view?: View;
}

interface Trial {
  catA: {
    a0v0: string;
    a0v1: string;
    a1v0: string;
    a1v1: string;
    attr0: string;
    attr1: string;
    imageId: string;
  };
  catB: { attr0: string; imageId: string; val0: string };
  catC: {
    attr0: string;
    imageId: string;
    productId: string;
    val0: string;
  };
  catE: {
    attr0: string;
    attr1: string;
    e0v0: string;
    e0v1: string;
    imageId: string;
    newAttrId: string | null;
    newValueId: string | null;
    valueIds: string[];
  };
  catLocale: { imageId: string };
  claims: Set<string>;
  created: {
    attrId: string;
    id: string;
    imageId: string;
    valueIds: string[];
  } | null;
  fixtureIds: Record<FixtureViewKey, string>;
  foreign: {
    attr0: string;
    id: string;
    imageId: string;
    val0: string;
  };
  imageIds: Record<string, string>;
  initial: {
    ids: Record<FixtureViewKey | "foreign", string>;
    probes: {
      foreignDeleteCode: string | undefined;
      foreignDeleteStatus: number;
      foreignGetCode: string | undefined;
      foreignGetStatus: number;
      foreignPatchCode: string | undefined;
      foreignPatchStatus: number;
      leakListMatchesOwn: boolean;
      listEsCode: string | undefined;
      listEsStatus: number;
      listNlCode: string | undefined;
      listNlStatus: number;
      shopEsCode: string | undefined;
      shopEsStatus: number;
      shopFrName: string | undefined;
      shopFrStatus: number;
    };
    productId: string;
    versions: Record<FixtureViewKey, number>;
    views: Record<FixtureViewKey, View>;
  };
  suffix: string;
  trackedAttributeIds: string[];
  trackedCategoryIds: string[];
  trackedValueIds: string[];
}

interface FixtureSnap {
  exists: boolean;
  view: View | null;
}

interface Snap {
  catCValueLinks: number;
  createdNames: { categories: number; rows: number };
  drifts: {
    cartKey: string[];
    level: string[];
    listing: string[];
    priceList: { priceListId: string; productId: string }[];
  };
  fixtures: Record<FixtureKey, FixtureSnap>;
  foreign: {
    attributeCount: number;
    exists: boolean;
    nameCount: number;
    version: number;
  };
  images: Record<string, number>;
  initial: Trial["initial"];
  orphans: {
    attributeRows: number;
    attributeTranslations: number;
    categoryTranslations: number;
    valueLinks: number;
    valueRows: number;
    valueTranslations: number;
  };
  productsInCatC: string[];
  suffix: string;
}

interface State {
  counts: Record<string, number>;
  deleted: Partial<Record<FixtureKey, boolean>>;
  settledStep: number;
  successes: Record<FixtureKey, number>;
  writes: Partial<Record<FixtureKey, View>>;
}

const EXPECTED_INVALID_CODES = [
  "CATEGORY_ATTRIBUTE_NOT_FOUND",
  "CATEGORY_ATTRIBUTE_NOT_FOUND",
  "CATEGORY_ATTRIBUTE_VALUE_NOT_FOUND",
  "TRANSLATION_NOT_FOUND",
  "TRANSLATION_LOCALE_NOT_FOUND",
];
const MISSING_ID = "00000000-0000-4000-8000-000000000099";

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
  const base = seed < 0n ? -seed : seed;
  let rest = base;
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

const attrIn = (
  category: Awaited<ReturnType<typeof createTestCategory>>,
  index: number,
) => {
  const attribute = category.attributes[index];
  if (!attribute) {
    throw new Error(`fixture category has no attribute ${index}`);
  }
  return attribute;
};

const valueIn = (
  category: Awaited<ReturnType<typeof createTestCategory>>,
  attributeIndex: number,
  valueIndex: number,
) => {
  const value = attrIn(category, attributeIndex).values[valueIndex];
  if (!value) {
    throw new Error(`fixture attribute has no value ${valueIndex}`);
  }
  return value;
};

const fixtureSnap = (
  result: { data?: unknown; status: number } | null | undefined,
): FixtureSnap => {
  if (result?.status !== 200 || !result.data) {
    return { exists: false, view: null };
  }
  return { exists: true, view: viewOf(result.data as RawCategory) };
};

const outcomeOf = async (
  response: PromiseLike<{
    data?: unknown;
    error?: unknown;
    status: number;
  }>,
): Promise<ApiReply> => {
  const { data, error, status } = await response;
  const value = errorValue(error);
  const raw = data as Partial<RawCategory> | undefined;
  const category =
    (status === 200 || status === 201) &&
    raw !== undefined &&
    typeof raw === "object" &&
    typeof raw.version === "number" &&
    typeof raw.name === "object" &&
    raw.image !== undefined;
  return {
    status,
    code: typeof value.code === "string" ? value.code : undefined,
    errorVersion:
      typeof value.version === "number" ? value.version : undefined,
    view: category ? viewOf(raw as RawCategory) : undefined,
  };
};

const statusCodeOf = async (
  response: PromiseLike<{ error?: unknown; status: number }>,
) => {
  const { error, status } = await response;
  const value = errorValue(error);
  return {
    status,
    code: typeof value.code === "string" ? value.code : undefined,
  };
};

const patchCategory = (
  id: string,
  body: unknown,
  version: number,
): PromiseLike<{ data?: unknown; error?: unknown; status: number }> =>
  categoryApi
    .categories({ id })
    .patch(body as never, { headers: { "x-version": version } });

type Act =
  | { op: "createRace" }
  | { op: "patchEComplex"; version: number }
  | { op: "patchInvalid"; version: number }
  | { op: "patchErrorGuards"; version: number }
  | { op: "translationLifecycle"; version: number }
  | { op: "imageAndDuplicateFr"; version: number }
  | { op: "patchCatARace"; version: number }
  | { op: "catCRefusals"; version: number }
  | { op: "deleteProductC" }
  | { op: "raceDeletePatchCatB"; version: number }
  | { op: "deleteCatCRace" }
  | { op: "patchCatAEmpty"; version: number }
  | { op: "deleteCatENewAttribute"; version: number }
  | { op: "renameCatA"; version: number };

const categoryHost = host<Trial, Act, Reply, Snap>({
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

    const [catA, catB, catC, catE, catLocale, foreign] = await Promise.all([
      createTestCategory({
        testDb,
        name: `base a ${suffix}`,
        attributeCount: 2,
        attributeValueCount: 2,
      }),
      createTestCategory({
        testDb,
        name: `base b ${suffix}`,
        attributeCount: 1,
        attributeValueCount: 1,
      }),
      createTestCategory({
        testDb,
        name: `base c ${suffix}`,
        attributeCount: 1,
        attributeValueCount: 1,
      }),
      createTestCategory({
        testDb,
        name: `base e ${suffix}`,
        attributeCount: 2,
        attributeValueCount: 2,
      }),
      createTestCategory({ testDb, name: `leak ${suffix}` }),
      createTestCategory({
        testDb,
        name: `leak ${suffix}`,
        attributeCount: 1,
        attributeValueCount: 1,
        organizationId: foreignOrg,
      }),
    ]);

    const fixtureIds: Record<FixtureViewKey, string> = {
      catA: catA.id,
      catB: catB.id,
      catC: catC.id,
      catE: catE.id,
      catLocale: catLocale.id,
    };

    const catCAttr0 = attrIn(catC, 0);
    const catCVal0 = valueIn(catC, 0, 0);
    const productResult = await productApi.products.post({
      translations: translated(`product c ${suffix}`, "category fixture"),
      status: "PUBLISHED",
      categoryId: catC.id,
      ...ownStock([
        {
          prices: [{ storeId: spiceWorldStoreId, amount: 500 }],
          attributeValueIds: [catCVal0.id],
          inventory: { quantity: 5, lowStockAt: 1 },
        },
      ]),
      images: [{ position: 0, file: file(cuminPath) }],
    });
    if (productResult.status !== 201 || !productResult.data) {
      throw new Error(
        `could not create fixture product: ${productResult.status} ${JSON.stringify(productResult.error)}`,
      );
    }

    const fixtureKeys: FixtureViewKey[] = [
      "catA",
      "catB",
      "catC",
      "catE",
      "catLocale",
    ];
    const initialResponses = await Promise.all(
      fixtureKeys.map((key) =>
        categoryApi.categories({ id: fixtureIds[key] }).get(),
      ),
    );
    const initialEntries = fixtureKeys.map((key, index) => {
      const result = initialResponses[index];
      if (result?.status !== 200 || !result.data) {
        throw new Error(`initial category ${key} could not be read`);
      }
      return [key, viewOf(result.data as RawCategory)] as const;
    });
    const initialViews = Object.fromEntries(initialEntries) as Record<
      FixtureViewKey,
      View
    >;
    const initialVersions = Object.fromEntries(
      fixtureKeys.map((key) => [key, initialViews[key].version]),
    ) as Record<FixtureViewKey, number>;

    const [
      leakList,
      foreignGet,
      foreignPatch,
      foreignDelete,
      esList,
      nlList,
      shopFrRaw,
      shopEs,
    ] = await Promise.all([
      categoryApi.categories.get({
        query: { locale: LOCALE, name: `leak ${suffix}` },
      }),
      statusCodeOf(categoryApi.categories({ id: foreign.id }).get()),
      statusCodeOf(
        patchCategory(
          foreign.id,
          {
            translations: {
              update: [{ locale: LOCALE, name: `stolen ${suffix}` }],
            },
          },
          1,
        ),
      ),
      statusCodeOf(categoryApi.categories({ id: foreign.id }).delete()),
      statusCodeOf(categoryApi.categories.get({ query: { locale: "es" } })),
      statusCodeOf(categoryApi.categories.get({ query: { locale: "nl" } })),
      shopApi.categories({ id: catLocale.id }).get({
        query: { locale: LOCALE },
      }),
      statusCodeOf(
        shopApi.categories({ id: catLocale.id }).get({ query: { locale: "es" } }),
      ),
    ]);

    const catAAttr0 = attrIn(catA, 0);
    const catAAttr1 = attrIn(catA, 1);
    const catEAttr0 = attrIn(catE, 0);
    const catEAttr1 = attrIn(catE, 1);

    return {
      suffix,
      fixtureIds,
      catA: {
        attr0: catAAttr0.id,
        attr1: catAAttr1.id,
        a0v0: valueIn(catA, 0, 0).id,
        a0v1: valueIn(catA, 0, 1).id,
        a1v0: valueIn(catA, 1, 0).id,
        a1v1: valueIn(catA, 1, 1).id,
        imageId: catA.imageId,
      },
      catB: {
        attr0: attrIn(catB, 0).id,
        val0: valueIn(catB, 0, 0).id,
        imageId: catB.imageId,
      },
      catC: {
        attr0: catCAttr0.id,
        val0: catCVal0.id,
        imageId: catC.imageId,
        productId: productResult.data.id,
      },
      catE: {
        attr0: catEAttr0.id,
        attr1: catEAttr1.id,
        e0v0: valueIn(catE, 0, 0).id,
        e0v1: valueIn(catE, 0, 1).id,
        valueIds: [valueIn(catE, 0, 0).id, valueIn(catE, 0, 1).id],
        newAttrId: null,
        newValueId: null,
        imageId: catE.imageId,
      },
      catLocale: { imageId: catLocale.imageId },
      claims: new Set(),
      created: null,
      foreign: {
        id: foreign.id,
        attr0: attrIn(foreign, 0).id,
        val0: valueIn(foreign, 0, 0).id,
        imageId: foreign.imageId,
      },
      imageIds: {
        catA: catA.imageId,
        catB: catB.imageId,
        catC: catC.imageId,
        catE: catE.imageId,
        catLocale: catLocale.imageId,
        foreign: foreign.imageId,
      },
      trackedCategoryIds: [
        catA.id,
        catB.id,
        catC.id,
        catE.id,
        catLocale.id,
        foreign.id,
      ],
      trackedAttributeIds: [
        catAAttr0.id,
        catAAttr1.id,
        attrIn(catB, 0).id,
        catCAttr0.id,
        catEAttr0.id,
        catEAttr1.id,
        attrIn(foreign, 0).id,
      ],
      trackedValueIds: [
        valueIn(catA, 0, 0).id,
        valueIn(catA, 0, 1).id,
        valueIn(catA, 1, 0).id,
        valueIn(catA, 1, 1).id,
        valueIn(catB, 0, 0).id,
        catCVal0.id,
        valueIn(catE, 0, 0).id,
        valueIn(catE, 0, 1).id,
        valueIn(catE, 1, 0).id,
        valueIn(catE, 1, 1).id,
        valueIn(foreign, 0, 0).id,
      ],
      initial: {
        views: initialViews,
        versions: initialVersions,
        ids: {
          catA: catA.id,
          catB: catB.id,
          catC: catC.id,
          catE: catE.id,
          catLocale: catLocale.id,
          foreign: foreign.id,
        },
        productId: productResult.data.id,
        probes: {
          leakListMatchesOwn:
            (leakList.data ?? []).length === 1 &&
            leakList.data?.[0]?.id === catLocale.id,
          foreignGetStatus: foreignGet.status,
          foreignGetCode: foreignGet.code,
          foreignPatchStatus: foreignPatch.status,
          foreignPatchCode: foreignPatch.code,
          foreignDeleteStatus: foreignDelete.status,
          foreignDeleteCode: foreignDelete.code,
          listEsStatus: esList.status,
          listEsCode: esList.code,
          listNlStatus: nlList.status,
          listNlCode: nlList.code,
          shopFrStatus: shopFrRaw.status,
          shopFrName:
            typeof shopFrRaw.data?.name === "string"
              ? shopFrRaw.data.name
              : undefined,
          shopEsStatus: shopEs.status,
          shopEsCode: shopEs.code,
        },
      },
    };
  },
  act: async (trial, action) => {
    if (trial.claims.has(action.op)) {
      return { skipped: true };
    }
    trial.claims.add(action.op);
    if (action.op === "createRace") {
      const fr = `created ${trial.suffix}`;
      const es = `cree ${trial.suffix}`;
      const body = {
        translations: [
          { locale: "fr", name: fr },
          { locale: "es", name: es },
        ],
        file: file(cuminPath),
        attributes: [
          {
            translations: [
              { locale: "fr", name: `forme ${trial.suffix}` },
              { locale: "es", name: `shape ${trial.suffix}` },
            ],
            values: [
              {
                translations: [
                  { locale: "fr", name: `rouge ${trial.suffix}` },
                  { locale: "es", name: `rojo ${trial.suffix}` },
                ],
              },
              {
                translations: [
                  { locale: "fr", name: `bleu ${trial.suffix}` },
                  { locale: "es", name: `azul ${trial.suffix}` },
                ],
              },
            ],
          },
        ],
      };
      const responses = await Promise.all([
        categoryApi.categories.post(body as never),
        categoryApi.categories.post(body as never),
      ]);
      const create = await Promise.all(
        responses.map((response) => outcomeOf(Promise.resolve(response))),
      );
      for (const [index, response] of responses.entries()) {
        const reply = create[index];
        if (
          reply?.status === 201 &&
          reply.view &&
          response.status === 201 &&
          response.data
        ) {
          const raw = response.data as unknown as RawCategory;
          const attribute = raw.attributes[0];
          if (!attribute) {
            throw new Error("created category has no attribute");
          }
          trial.created = {
            id: raw.id,
            imageId: raw.image.id,
            attrId: attribute.id,
            valueIds: attribute.values.map(({ id }) => id),
          };
          trial.trackedCategoryIds.push(raw.id);
          trial.trackedAttributeIds.push(attribute.id);
          trial.trackedValueIds.push(...attribute.values.map(({ id }) => id));
          trial.imageIds.created = raw.image.id;
        }
      }
      const createdList = await categoryApi.categories.get({
        query: { locale: LOCALE, name: fr },
      });
      const createdIds = (createdList.data ?? []).map(({ id }) => id);
      return {
        create,
        createdListMatches:
          createdIds.length === 1 && createdIds[0] === trial.created?.id,
      };
    }
    if (action.op === "patchEComplex") {
      const newAttrName = `new attr e ${trial.suffix}`;
      const newValueName = `new value e ${trial.suffix}`;
      const reply = await outcomeOf(
        patchCategory(
          trial.fixtureIds.catE,
          {
            translations: {
              update: [
                { locale: LOCALE, name: `renamed e ${trial.suffix}` },
              ],
            },
            attributes: {
              create: [
                {
                  translations: [{ locale: LOCALE, name: newAttrName }],
                  values: [
                    { translations: [{ locale: LOCALE, name: newValueName }] },
                  ],
                },
              ],
              update: [
                {
                  id: trial.catE.attr0,
                  translations: {
                    update: [
                      {
                        locale: LOCALE,
                        name: `attr e zero renamed ${trial.suffix}`,
                      },
                    ],
                  },
                },
              ],
              delete: [trial.catE.attr1],
            },
            values: {
              create: [
                {
                  attributeId: trial.catE.attr0,
                  translations: [
                    { locale: LOCALE, name: `added value e ${trial.suffix}` },
                  ],
                },
              ],
              update: [
                {
                  id: trial.catE.e0v0,
                  translations: {
                    update: [
                      {
                        locale: LOCALE,
                        name: `value e zero renamed ${trial.suffix}`,
                      },
                    ],
                  },
                },
              ],
              delete: [trial.catE.e0v1],
            },
          },
          action.version,
        ),
      );
      if (reply.status === 200 && reply.view) {
        const rawView = reply.view;
        const kept = rawView.attributes.find(
          ({ id }) => id === trial.catE.attr0,
        );
        const created = rawView.attributes.find(
          (attribute) => attribute.name[LOCALE] === newAttrName,
        );
        if (kept && created?.values[0]) {
          trial.catE.valueIds = kept.values.map(({ id }) => id);
          trial.catE.newAttrId = created.id;
          trial.catE.newValueId = created.values[0].id;
          trial.trackedAttributeIds.push(created.id);
          trial.trackedValueIds.push(created.values[0].id);
        }
      }
      return { status: reply.status, view: reply.view, code: reply.code };
    }
    if (action.op === "patchInvalid") {
      const invalidRefs = await categoryApi
        .categories({ id: trial.fixtureIds.catE })
        .patch(
          {
            translations: {
              update: [{ locale: "en", name: "not there" }],
            },
            attributes: {
              update: [
                {
                  id: trial.foreign.attr0,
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
                  attributeId: trial.foreign.attr0,
                  translations: [
                    { locale: LOCALE, name: `orphan ${trial.suffix}` },
                  ],
                },
              ],
              update: [
                {
                  id: trial.foreign.val0,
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
      const refsValue = errorValue(invalidRefs.error);
      const codes = problemCodesOf(refsValue);
      const malformed = await categoryApi
        .categories({ id: trial.fixtureIds.catE })
        .patch(
          {
            attributes: {
              update: [
                {
                  id: trial.catE.attr0,
                  translations: {
                    update: [
                      {
                        locale: LOCALE,
                        name: `changed malformed ${trial.suffix}`,
                      },
                    ],
                  },
                },
              ],
              delete: [trial.catE.attr0],
            },
          },
          { headers: { "x-version": action.version } },
        );
      const malformedValue = errorValue(malformed.error);
      return {
        invalidRefs: {
          status: invalidRefs.status,
          code:
            typeof refsValue.code === "string" ? refsValue.code : undefined,
          problemCodes: codes,
          problemCount: codes.length,
        },
        invalidMalformed: {
          status: malformed.status,
          property:
            typeof malformedValue.property === "string"
              ? malformedValue.property
              : undefined,
          code:
            typeof malformedValue.code === "string"
              ? malformedValue.code
              : undefined,
        },
      };
    }
    if (action.op === "patchErrorGuards") {
      const last = await categoryApi
        .categories({ id: trial.fixtureIds.catE })
        .patch(
          {
            translations: {
              update: [
                { locale: LOCALE, name: `ghost last ${trial.suffix}` },
              ],
            },
            values: { delete: trial.catE.valueIds },
          },
          { headers: { "x-version": action.version } },
        );
      const lastValue = errorValue(last.error);
      const duplicate = await categoryApi
        .categories({ id: trial.fixtureIds.catE })
        .patch(
          {
            translations: {
              update: [{ locale: LOCALE, name: `ghost e ${trial.suffix}` }],
            },
            attributes: {
              create: [
                {
                  translations: [
                    {
                      locale: LOCALE,
                      name: `attr e zero renamed ${trial.suffix}`,
                    },
                  ],
                  values: [
                    {
                      translations: [
                        { locale: LOCALE, name: `dup val ${trial.suffix}` },
                      ],
                    },
                  ],
                },
              ],
            },
          },
          { headers: { "x-version": action.version } },
        );
      const duplicateValue = errorValue(duplicate.error);
      const ids = Array.isArray(lastValue.ids)
        ? lastValue.ids.filter((id): id is string => typeof id === "string")
        : undefined;
      return {
        lastValue: {
          status: last.status,
          code:
            typeof lastValue.code === "string" ? lastValue.code : undefined,
          field:
            typeof lastValue.field === "string" ? lastValue.field : undefined,
          ids,
        },
        duplicateName: {
          status: duplicate.status,
          code:
            typeof duplicateValue.code === "string"
              ? duplicateValue.code
              : undefined,
        },
      };
    }
    if (action.op === "translationLifecycle") {
      const added = await outcomeOf(
        patchCategory(
          trial.fixtureIds.catLocale,
          {
            translations: {
              create: [{ locale: "es", name: `locale es ${trial.suffix}` }],
            },
          },
          action.version,
        ),
      );
      if (added.status !== 200 || !added.view) {
        return { lifecycle: [added] };
      }
      const updated = await outcomeOf(
        patchCategory(
          trial.fixtureIds.catLocale,
          {
            translations: {
              update: [{ locale: "es", name: `locale es two ${trial.suffix}` }],
            },
          },
          added.view.version,
        ),
      );
      if (updated.status !== 200 || !updated.view) {
        return { lifecycle: [added, updated] };
      }
      const removed = await outcomeOf(
        patchCategory(
          trial.fixtureIds.catLocale,
          { translations: { delete: ["es"] } },
          updated.view.version,
        ),
      );
      return { lifecycle: [added, updated, removed] };
    }
    if (action.op === "imageAndDuplicateFr") {
      const createdId = trial.created?.id;
      if (!createdId) {
        throw new Error("created category is missing");
      }
      const duplicateFr = await outcomeOf(
        patchCategory(
          createdId,
          {
            translations: {
              create: [{ locale: LOCALE, name: `dup fr ${trial.suffix}` }],
            },
          },
          action.version,
        ),
      );
      const image = await outcomeOf(
        patchCategory(createdId, { file: file(curcumaPath) }, action.version),
      );
      return { duplicateFr, image };
    }
    if (action.op === "patchCatARace") {
      const a = trial.catA;
      const bodyA = {
        translations: {
          update: [{ locale: LOCALE, name: `cat a a one ${trial.suffix}` }],
        },
        attributes: {
          update: [
            {
              id: a.attr0,
              translations: {
                update: [
                  { locale: LOCALE, name: `attr a zero a one ${trial.suffix}` },
                ],
              },
            },
            {
              id: a.attr1,
              translations: {
                update: [
                  { locale: LOCALE, name: `attr a one a one ${trial.suffix}` },
                ],
              },
            },
          ],
        },
        values: {
          update: [
            {
              id: a.a0v0,
              translations: {
                update: [
                  { locale: LOCALE, name: `val a00 a one ${trial.suffix}` },
                ],
              },
            },
            {
              id: a.a1v0,
              translations: {
                update: [
                  { locale: LOCALE, name: `val a10 a one ${trial.suffix}` },
                ],
              },
            },
          ],
          create: [
            {
              attributeId: a.attr0,
              translations: [
                { locale: LOCALE, name: `new val a one ${trial.suffix}` },
              ],
            },
          ],
          delete: [a.a0v1],
        },
      };
      const bodyB = {
        translations: {
          update: [{ locale: LOCALE, name: `cat a b one ${trial.suffix}` }],
        },
        attributes: {
          update: [
            {
              id: a.attr0,
              translations: {
                update: [
                  { locale: LOCALE, name: `attr a zero b one ${trial.suffix}` },
                ],
              },
            },
            {
              id: a.attr1,
              translations: {
                update: [
                  { locale: LOCALE, name: `attr a one b one ${trial.suffix}` },
                ],
              },
            },
          ],
        },
        values: {
          update: [
            {
              id: a.a0v0,
              translations: {
                update: [
                  { locale: LOCALE, name: `val a00 b one ${trial.suffix}` },
                ],
              },
            },
            {
              id: a.a1v0,
              translations: {
                update: [
                  { locale: LOCALE, name: `val a10 b one ${trial.suffix}` },
                ],
              },
            },
          ],
          create: [
            {
              attributeId: a.attr1,
              translations: [
                { locale: LOCALE, name: `new val b one ${trial.suffix}` },
              ],
            },
          ],
          delete: [a.a0v1, a.a1v1],
        },
      };
      const [replyA, replyB] = await Promise.all([
        outcomeOf(patchCategory(trial.fixtureIds.catA, bodyA, action.version)),
        outcomeOf(patchCategory(trial.fixtureIds.catA, bodyB, action.version)),
      ]);
      return { race: [replyA, replyB] };
    }
    if (action.op === "catCRefusals") {
      const deleted = await outcomeOf(
        categoryApi.categories({ id: trial.fixtureIds.catC }).delete() as never,
      );
      const attrDelete = await outcomeOf(
        patchCategory(
          trial.fixtureIds.catC,
          {
            translations: {
              update: [{ locale: LOCALE, name: `ghost c ${trial.suffix}` }],
            },
            attributes: { delete: [trial.catC.attr0] },
          },
          action.version,
        ),
      );
      return { catCDelete: deleted, catCAttr: attrDelete };
    }
    if (action.op === "deleteProductC") {
      const { error, status } = await productApi
        .products({ id: trial.catC.productId })
        .delete();
      const value = errorValue(error);
      return {
        deleteProduct: {
          status,
          code: typeof value.code === "string" ? value.code : undefined,
        },
      };
    }
    if (action.op === "raceDeletePatchCatB") {
      const [patchB, deleteB] = await Promise.all([
        outcomeOf(
          patchCategory(
            trial.fixtureIds.catB,
            {
              translations: {
                update: [
                  { locale: LOCALE, name: `delete b ${trial.suffix}` },
                ],
              },
              attributes: {
                update: [
                  {
                    id: trial.catB.attr0,
                    translations: {
                      update: [
                        {
                          locale: LOCALE,
                          name: `attr b renamed ${trial.suffix}`,
                        },
                      ],
                    },
                  },
                ],
              },
            },
            action.version,
          ),
        ),
        outcomeOf(
          categoryApi
            .categories({ id: trial.fixtureIds.catB })
            .delete() as never,
        ),
      ]);
      return { patchB, deleteB };
    }
    if (action.op === "deleteCatCRace") {
      const [first, second] = await Promise.all([
        outcomeOf(
          categoryApi
            .categories({ id: trial.fixtureIds.catC })
            .delete() as never,
        ),
        outcomeOf(
          categoryApi
            .categories({ id: trial.fixtureIds.catC })
            .delete() as never,
        ),
      ]);
      const [catBRes, catCRes, listB, listC, shopB] = await Promise.all([
        statusCodeOf(categoryApi.categories({ id: trial.fixtureIds.catB }).get()),
        statusCodeOf(categoryApi.categories({ id: trial.fixtureIds.catC }).get()),
        categoryApi.categories.get({
          query: { locale: LOCALE, name: `base b ${trial.suffix}` },
        }),
        categoryApi.categories.get({
          query: { locale: LOCALE, name: `base c ${trial.suffix}` },
        }),
        shopApi.categories.get({
          query: { locale: LOCALE, name: `base b ${trial.suffix}` },
        }),
      ]);
      return {
        deleteC: [first, second],
        probes: {
          getB: catBRes,
          getC: catCRes,
          listB: (listB.data ?? []).length,
          listC: (listC.data ?? []).length,
          shopBStatus: shopB.status,
          shopBLength: (shopB.data ?? []).length,
        },
      };
    }
    if (action.op === "patchCatAEmpty") {
      const reply = await outcomeOf(
        patchCategory(trial.fixtureIds.catA, {}, action.version),
      );
      return {
        status: reply.status,
        code: reply.code,
        view: reply.view,
      };
    }
    if (action.op === "deleteCatENewAttribute") {
      const newAttrId = trial.catE.newAttrId;
      if (!newAttrId) {
        throw new Error("new attribute is missing");
      }
      const reply = await outcomeOf(
        patchCategory(
          trial.fixtureIds.catE,
          { attributes: { delete: [newAttrId] } },
          action.version,
        ),
      );
      return {
        status: reply.status,
        code: reply.code,
        view: reply.view,
      };
    }
    const reply = await outcomeOf(
      patchCategory(
        trial.fixtureIds.catA,
        {
          translations: {
            update: [{ locale: LOCALE, name: `cat a final ${trial.suffix}` }],
          },
        },
        action.version,
      ),
    );
    return { status: reply.status, code: reply.code, view: reply.view };
  },
  observe: async (trial) => {
    const fixtureKeys: FixtureViewKey[] = [
      "catA",
      "catB",
      "catC",
      "catE",
      "catLocale",
    ];
    const createdFr = `created ${trial.suffix}`;
    const createdEs = `cree ${trial.suffix}`;
    const [
      categoryResponses,
      createdRes,
      productRes,
      categoryRows,
      attributeRows,
      valueRows,
      categoryTranslations,
      attributeTranslations,
      valueTranslations,
      imageRows,
      linkRows,
      listingD,
      priceListD,
      cartKeyD,
      levelD,
    ] = await Promise.all([
      Promise.all(
        fixtureKeys.map((key) =>
          categoryApi.categories({ id: trial.fixtureIds[key] }).get(),
        ),
      ),
      trial.created
        ? categoryApi.categories({ id: trial.created.id }).get()
        : Promise.resolve(null),
      productApi.products.get({
        query: { locale: LOCALE, categories: [trial.fixtureIds.catC], take: 10 },
      }),
      testDb.db
        .select({ id: categoryTable.id, version: categoryTable.version })
        .from(categoryTable)
        .where(inArray(categoryTable.id, trial.trackedCategoryIds)),
      testDb.db
        .select({
          id: attributeTable.id,
          categoryId: attributeTable.categoryId,
        })
        .from(attributeTable)
        .where(
          or(
            inArray(attributeTable.id, trial.trackedAttributeIds),
            inArray(attributeTable.categoryId, trial.trackedCategoryIds),
          ),
        ),
      testDb.db
        .select({
          id: attributeValueTable.id,
          attributeId: attributeValueTable.attributeId,
        })
        .from(attributeValueTable)
        .where(
          or(
            inArray(attributeValueTable.id, trial.trackedValueIds),
            inArray(attributeValueTable.attributeId, trial.trackedAttributeIds),
          ),
        ),
      testDb.db
        .select({
          categoryId: categoryTranslationTable.categoryId,
          name: categoryTranslationTable.name,
        })
        .from(categoryTranslationTable)
        .where(
          or(
            inArray(categoryTranslationTable.categoryId, trial.trackedCategoryIds),
            inArray(categoryTranslationTable.name, [createdFr, createdEs]),
          ),
        ),
      testDb.db
        .select({ attributeId: attributeTranslationTable.attributeId })
        .from(attributeTranslationTable)
        .where(
          or(
            inArray(attributeTranslationTable.attributeId, trial.trackedAttributeIds),
            inArray(attributeTranslationTable.categoryId, trial.trackedCategoryIds),
          ),
        ),
      testDb.db
        .select({
          attributeValueId: attributeValueTranslationTable.attributeValueId,
        })
        .from(attributeValueTranslationTable)
        .where(
          inArray(
            attributeValueTranslationTable.attributeValueId,
            trial.trackedValueIds,
          ),
        ),
      testDb.db
        .select({ id: imageTable.id })
        .from(imageTable)
        .where(inArray(imageTable.id, Object.values(trial.imageIds))),
      testDb.db
        .select({ a: attributeValueToProductVariantTable.a })
        .from(attributeValueToProductVariantTable)
        .where(inArray(attributeValueToProductVariantTable.a, trial.trackedValueIds)),
      listingDrift(testDb),
      priceListListingDrift(testDb),
      cartKeyDrift(testDb),
      levelDrift(testDb),
    ]);
    const categoryIds = new Set(categoryRows.map(({ id }) => id));
    const attributeIds = new Set(attributeRows.map(({ id }) => id));
    const valueIds = new Set(valueRows.map(({ id }) => id));
    const imageIds = new Set(imageRows.map(({ id }) => id));
    const createdRows = categoryTranslations.filter(
      ({ name }) => name === createdFr || name === createdEs,
    );
    const orphans = {
      categoryTranslations: categoryTranslations.filter(
        ({ categoryId }) => !categoryIds.has(categoryId),
      ).length,
      attributeRows: attributeRows.filter(
        ({ categoryId }) => !categoryIds.has(categoryId),
      ).length,
      attributeTranslations: attributeTranslations.filter(
        ({ attributeId }) => !attributeIds.has(attributeId),
      ).length,
      valueRows: valueRows.filter(
        ({ attributeId }) => !attributeIds.has(attributeId),
      ).length,
      valueTranslations: valueTranslations.filter(
        ({ attributeValueId }) => !valueIds.has(attributeValueId),
      ).length,
      valueLinks: linkRows.filter(({ a }) => !valueIds.has(a)).length,
    };
    const foreignRow = categoryRows.find(({ id }) => id === trial.foreign.id);
    const foreign = {
      exists: Boolean(foreignRow),
      version: foreignRow?.version ?? -1,
      nameCount: categoryTranslations.filter(
        ({ categoryId }) => categoryId === trial.foreign.id,
      ).length,
      attributeCount: attributeRows.filter(
        ({ categoryId }) => categoryId === trial.foreign.id,
      ).length,
    };
    const fixtures = Object.fromEntries(
      fixtureKeys.map((key, index) => [
        key,
        fixtureSnap(categoryResponses[index] as never),
      ]),
    ) as Record<FixtureViewKey, FixtureSnap>;
    return {
      suffix: trial.suffix,
      initial: trial.initial,
      fixtures: {
        ...fixtures,
        created: fixtureSnap(createdRes as never),
      },
      productsInCatC: (productRes.data ?? []).map(({ id }) => id),
      images: Object.fromEntries(
        Object.entries(trial.imageIds).map(([key, id]) => [
          key,
          imageIds.has(id) ? 1 : 0,
        ]),
      ),
      orphans,
      createdNames: {
        rows: createdRows.length,
        categories: new Set(createdRows.map(({ categoryId }) => categoryId))
          .size,
      },
      foreign,
      catCValueLinks: linkRows.filter(({ a }) => a === trial.catC.val0)
        .length,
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

const initialSuccesses = (): Record<FixtureKey, number> => ({
  catA: 0,
  catB: 0,
  catC: 0,
  catE: 0,
  catLocale: 0,
  created: 0,
});

const bump = (state: State, key: string) => {
  state.counts[key] = (state.counts[key] ?? 0) + 1;
};

const recordView = (
  state: State,
  key: FixtureKey,
  view: View | undefined,
  actionVersion: number,
  suffix: string,
) => {
  if (!view) {
    assert(false, `patch-view-present-${suffix}`, "patch returned no view");
    return;
  }
  assert(
    view.version === actionVersion + 1,
    `patch-version-bumped-${suffix}`,
    `sent ${actionVersion}, got ${view.version}`,
  );
  state.writes[key] = view;
  state.successes[key] += 1;
};

const checkCount = (
  state: { readonly counts: Readonly<Record<string, number>> },
  done: number,
  minStep: number,
  key: string,
  expected: number,
  name: string,
) => {
  if (done < minStep) {
    return;
  }
  const actual = state.counts[key] ?? 0;
  assert(
    actual === expected,
    name,
    `${key} count ${actual}, expected ${expected}`,
  );
};

export default test<Act, State, { category: typeof categoryHost }>({
  id: "category-behavior-races",
  description:
    "Category create, attribute/value operations, images, translations, locale isolation, in-use refusals and concurrent PATCH/delete races stay serialized, exact and drift-free.",
  maxSteps: 14,
  concurrency: 2,
  hosts: { category: categoryHost },
  state: () => ({
    settledStep: 0,
    counts: {},
    successes: initialSuccesses(),
    writes: {},
    deleted: {},
  }),
  choices(w): Choice<Act>[] {
    const s = w.snapshots.category;
    const st = w.state;
    const step = (st.settledStep ?? 0) + 1;
    const version = (key: FixtureViewKey) =>
      s.fixtures[key]?.view?.version ?? s.initial.versions[key];
    const createdVersion =
      s.fixtures.created?.view?.version ?? st.writes.created?.version ?? 1;
    if (step === 1) {
      return [choice<Act>({ op: "createRace" })];
    }
    if (step === 2) {
      return [choice<Act>({ op: "patchEComplex", version: version("catE") })];
    }
    if (step === 3) {
      return [choice<Act>({ op: "patchInvalid", version: version("catE") })];
    }
    if (step === 4) {
      return [
        choice<Act>({ op: "patchErrorGuards", version: version("catE") }),
      ];
    }
    if (step === 5) {
      return [
        choice<Act>({
          op: "translationLifecycle",
          version: version("catLocale"),
        }),
      ];
    }
    if (step === 6) {
      return [
        choice<Act>({
          op: "imageAndDuplicateFr",
          version: createdVersion,
        }),
      ];
    }
    if (step === 7) {
      return [
        choice<Act>({ op: "patchCatARace", version: version("catA") }),
      ];
    }
    if (step === 8) {
      return [choice<Act>({ op: "catCRefusals", version: version("catC") })];
    }
    if (step === 9) {
      return [choice<Act>({ op: "deleteProductC" })];
    }
    if (step === 10) {
      return [
        choice<Act>({
          op: "raceDeletePatchCatB",
          version: version("catB"),
        }),
      ];
    }
    if (step === 11) {
      return [choice<Act>({ op: "deleteCatCRace" })];
    }
    if (step === 12) {
      return [
        choice<Act>({ op: "patchCatAEmpty", version: version("catA") }),
      ];
    }
    if (step === 13) {
      return [
        choice<Act>({
          op: "deleteCatENewAttribute",
          version: version("catE"),
        }),
      ];
    }
    if (step === 14) {
      return [choice<Act>({ op: "renameCatA", version: version("catA") })];
    }
    return [];
  },
  act(w, action) {
    w.hosts.category.send(action);
  },
  reply(w, sent, raw) {
    const reply = raw as Reply;
    const action = sent.action as Act;
    const s = w.snapshots.category;
    const suffix = s.suffix;
    const st = w.state;
    st.settledStep = Math.max(st.settledStep ?? 0, sent.step);
    if (reply.skipped === true) {
      return;
    }
    if (action.op === "createRace") {
      const results = reply.create ?? [];
      assert(
        results.length === 2,
        "create-race-two-responses",
        `got ${results.length}`,
      );
      const ok = results.filter(({ status }) => status === 201);
      const conflict = results.filter(({ status }) => status === 409);
      assert(
        ok.length === 1 && conflict.length === 1,
        "create-race-one-winner",
        JSON.stringify(results.map(({ status, code }) => [status, code])),
      );
      assert(
        reply.createdListMatches === true,
        "create-listed-once",
        `created list matched ${reply.createdListMatches}`,
      );
      const winner = ok[0];
      const loser = conflict[0];
      if (!(winner && loser)) {
        return;
      }
      assert(
        loser.code === "CATEGORY_NAME_ALREADY_EXISTS",
        "create-race-conflict-code",
        `loser ${loser.code ?? ""}`,
      );
      assert(
        winner.view?.version === 1,
        "create-race-version-one",
        `winner version ${winner.view?.version ?? -1}`,
      );
      if (!winner.view) {
        return;
      }
      const view = winner.view;
      bump(st, "create:201");
      bump(st, "create:409");
      assert(
        view.name.fr === `created ${suffix}` &&
          view.name.es === `cree ${suffix}`,
        "create-translations-exact",
        JSON.stringify(view.name),
      );
      assert(
        view.image.position === 0,
        "create-image-position-zero",
        `position ${view.image.position}`,
      );
      assert(
        view.attributes.length === 1 && view.attributes[0]?.values.length === 2,
        "create-attribute-values-count",
        JSON.stringify(view.attributes.map(({ values }) => values.length)),
      );
      const attribute = view.attributes[0];
      if (attribute) {
        assert(
          attribute.name.fr === `forme ${suffix}` &&
            attribute.name.es === `shape ${suffix}`,
          "create-attribute-translations-exact",
          JSON.stringify(attribute.name),
        );
        assert(
          attribute.values
            .map(({ value }) => value.fr)
            .toSorted()
            .join(",") ===
            [`bleu ${suffix}`, `rouge ${suffix}`].sort().join(","),
          "create-value-translations-fr-exact",
          JSON.stringify(attribute.values.map(({ value }) => value.fr)),
        );
        assert(
          attribute.values
            .map(({ value }) => value.es)
            .toSorted()
            .join(",") ===
            [`azul ${suffix}`, `rojo ${suffix}`].sort().join(","),
          "create-value-translations-es-exact",
          JSON.stringify(attribute.values.map(({ value }) => value.es)),
        );
      }
      st.writes.created = view;
      st.successes.created += 1;
      return;
    }
    if (action.op === "patchEComplex") {
      assert(
        reply.status === 200,
        "patch-e-complex-200",
        `patch returned ${reply.status} ${reply.code ?? ""}`,
      );
      bump(st, "patchEComplex:200");
      if (!reply.view) {
        return;
      }
      const view = reply.view;
      assert(
        view.name.fr === `renamed e ${suffix}`,
        "patch-e-complex-name-exact",
        JSON.stringify(view.name),
      );
      assert(
        view.attributes.length === 2,
        "patch-e-complex-attribute-count",
        `attributes ${view.attributes.length}`,
      );
      const kept = view.attributes.find(
        ({ name }) => name.fr === `attr e zero renamed ${suffix}`,
      );
      const added = view.attributes.find(
        ({ name }) => name.fr === `new attr e ${suffix}`,
      );
      assert(
        kept !== undefined,
        "patch-e-complex-attribute-renamed",
        JSON.stringify(view.attributes.map(({ name }) => name)),
      );
      assert(
        added !== undefined &&
          added.values.length === 1 &&
          added.values[0]?.value.fr === `new value e ${suffix}`,
        "patch-e-complex-attribute-created",
        JSON.stringify(added?.values.map(({ value }) => value)),
      );
      assert(
        kept?.values.length === 2 &&
          kept.values
            .map(({ value }) => value.fr)
            .toSorted()
            .join(",") ===
            [`added value e ${suffix}`, `value e zero renamed ${suffix}`]
              .sort()
              .join(","),
        "patch-e-complex-values-mutated",
        JSON.stringify(kept?.values.map(({ value }) => value)),
      );
      recordView(st, "catE", reply.view, action.version, "patch-e-complex");
      return;
    }
    if (action.op === "patchInvalid") {
      const refs = reply.invalidRefs;
      const malformed = reply.invalidMalformed;
      assert(
        refs?.status === 422 && refs.code === "PATCH_REJECTED",
        "invalid-refs-status",
        JSON.stringify(refs),
      );
      assert(
        refs?.problemCount === EXPECTED_INVALID_CODES.length &&
          JSON.stringify(refs.problemCodes) ===
            JSON.stringify(EXPECTED_INVALID_CODES),
        "invalid-refs-lists-every-problem",
        JSON.stringify(refs?.problemCodes),
      );
      assert(
        malformed?.status === 422 && malformed.property === "/attributes",
        "invalid-malformed-status",
        JSON.stringify(malformed),
      );
      bump(st, "patchInvalidRefs:422");
      bump(st, "patchInvalidMalformed:422");
      return;
    }
    if (action.op === "patchErrorGuards") {
      const last = reply.lastValue;
      assert(
        last?.status === 409 &&
          last.code === "ATTRIBUTE_VALUE_LAST_VALUE" &&
          last.field === "values.delete" &&
          last.ids?.length === 1 &&
          s.initial.views.catE.attributes.some(
            ({ id }) => id === last.ids?.[0],
          ),
        "last-value-refused",
        JSON.stringify(last),
      );
      const duplicate = reply.duplicateName;
      assert(
        duplicate?.status === 409 &&
          duplicate.code === "ATTRIBUTE_NAME_ALREADY_EXISTS",
        "duplicate-name-refused",
        JSON.stringify(duplicate),
      );
      bump(st, "patchLastValue:409");
      bump(st, "patchDuplicateName:409");
      return;
    }
    if (action.op === "translationLifecycle") {
      const steps = reply.lifecycle ?? [];
      assert(
        steps.length === 3 &&
          steps[0]?.status === 200 &&
          steps[0].view?.name.fr === `leak ${suffix}` &&
          steps[0].view.name.es === `locale es ${suffix}` &&
          steps[1]?.status === 200 &&
          steps[1].view?.name.fr === `leak ${suffix}` &&
          steps[1].view.name.es === `locale es two ${suffix}` &&
          steps[2]?.status === 200 &&
          steps[2].view?.name.fr === `leak ${suffix}` &&
          Object.keys(steps[2].view?.name ?? {}).join(",") === "fr",
        "translation-lifecycle-ok",
        JSON.stringify(steps.map(({ status, view }) => [status, view?.name])),
      );
      for (const entry of steps) {
        if (entry.status === 200) {
          bump(st, "translationLifecycle:200");
        }
      }
      const final = steps[2]?.view;
      if (final) {
        assert(
          final.version === action.version + 3,
          "translation-lifecycle-version",
          `sent ${action.version}, final ${final.version}`,
        );
        st.writes.catLocale = final;
        st.successes.catLocale += 3;
      }
      return;
    }
    if (action.op === "imageAndDuplicateFr") {
      const duplicate = reply.duplicateFr;
      assert(
        duplicate?.status === 409 &&
          duplicate.code === "TRANSLATION_ALREADY_EXISTS",
        "created-duplicate-fr-refused",
        JSON.stringify(duplicate),
      );
      const image = reply.image;
      assert(
        image?.status === 200,
        "replace-image-status-200",
        JSON.stringify(image),
      );
      const previous = st.writes.created;
      assert(
        previous !== undefined &&
          image?.view?.image.id === previous.image.id &&
          image?.view.image.position === 0,
        "replace-image-id-position-kept",
        `before ${previous?.image.id ?? ""}, after ${image?.view?.image.id ?? ""}`,
      );
      assert(
        previous !== undefined &&
          image?.view !== undefined &&
          image.view.image.keyThumb !== previous.image.keyThumb &&
          image.view.image.keyMedium !== previous.image.keyMedium &&
          image.view.image.keyLarge !== previous.image.keyLarge,
        "replace-image-keys-changed",
        `before ${previous?.image.keyThumb ?? ""}, after ${image?.view?.image.keyThumb ?? ""}`,
      );
      bump(st, "duplicateFr:409");
      bump(st, "imageReplace:200");
      recordView(st, "created", image?.view, action.version, "replace-image");
      return;
    }
    if (action.op === "patchCatARace") {
      const results = reply.race ?? [];
      assert(
        results.length === 2,
        "cat-a-race-two-responses",
        `got ${results.length}`,
      );
      const ok = results.filter(({ status }) => status === 200);
      const conflict = results.filter(({ status }) => status === 409);
      assert(
        ok.length === 1 && conflict.length === 1,
        "cat-a-race-one-winner",
        JSON.stringify(results.map(({ status, code }) => [status, code])),
      );
      const winner = ok[0];
      const loser = conflict[0];
      if (!(winner?.view && loser)) {
        return;
      }
      assert(
        loser.code === "VERSION_CONFLICT" &&
          loser.errorVersion === action.version + 1,
        "cat-a-race-conflict-version",
        JSON.stringify(loser),
      );
      const view = winner.view;
      assert(
        view.version === action.version + 1,
        "cat-a-race-version-bumped",
        `sent ${action.version}, got ${view.version}`,
      );
      const variant = view.name.fr?.includes("a one") ? "a" : "b";
      assert(
        view.name.fr === `cat a ${variant} one ${suffix}`,
        "cat-a-race-name-exact",
        `${view.name.fr ?? ""} (${variant})`,
      );
      assert(
        view.attributes.length === 2 &&
          view.attributes.every(
            ({ name }) =>
              name.fr?.startsWith("attr a ") === true &&
              name.fr.includes(`${variant} one`),
          ),
        "cat-a-race-attribute-names",
        JSON.stringify(view.attributes.map(({ name }) => name)),
      );
      const totalValues = view.attributes.reduce(
        (sum, attribute) => sum + attribute.values.length,
        0,
      );
      assert(
        totalValues === (variant === "a" ? 4 : 3),
        "cat-a-race-shape",
        `variant ${variant} values ${totalValues}`,
      );
      bump(st, "patchCatARace:200");
      bump(st, "patchCatARace:409");
      recordView(st, "catA", view, action.version, "cat-a-race");
      return;
    }
    if (action.op === "catCRefusals") {
      assert(
        reply.catCDelete?.status === 400 &&
          reply.catCDelete.code === "CATEGORY_IN_USE",
        "cat-c-delete-refused",
        JSON.stringify(reply.catCDelete),
      );
      assert(
        reply.catCAttr?.status === 409 &&
          reply.catCAttr.code === "ATTRIBUTE_VALUE_IN_USE",
        "cat-c-attr-delete-refused",
        JSON.stringify(reply.catCAttr),
      );
      bump(st, "catCDelete:400");
      bump(st, "catCAttrDelete:409");
      return;
    }
    if (action.op === "deleteProductC") {
      assert(
        reply.deleteProduct?.status === 200,
        "delete-product-200",
        JSON.stringify(reply.deleteProduct),
      );
      bump(st, "deleteProductC:200");
      return;
    }
    if (action.op === "raceDeletePatchCatB") {
      const patchB = reply.patchB;
      const deleteB = reply.deleteB;
      assert(
        deleteB?.status === 200,
        "delete-cat-b-200",
        JSON.stringify(deleteB),
      );
      assert(
        patchB?.status === 200 || patchB?.status === 404,
        "patch-cat-b-allowed",
        JSON.stringify(patchB),
      );
      if (patchB?.status === 200) {
        assert(
          patchB.view?.name.fr === `delete b ${suffix}`,
          "cat-b-patch-name",
          JSON.stringify(patchB.view?.name),
        );
        bump(st, "patchCatB:200");
        recordView(st, "catB", patchB.view, action.version, "cat-b");
      } else if (patchB?.status === 404) {
        assert(
          patchB.code === "CATEGORY_NOT_FOUND",
          "cat-b-patch-404-code",
          JSON.stringify(patchB),
        );
        bump(st, "patchCatB:404");
      }
      bump(st, "deleteCatB:200");
      st.deleted.catB = true;
      return;
    }
    if (action.op === "deleteCatCRace") {
      const results = reply.deleteC ?? [];
      assert(
        results.length === 2,
        "cat-c-delete-two-responses",
        `got ${results.length}`,
      );
      const ok = results.filter(({ status }) => status === 200);
      const gone = results.filter(({ status }) => status === 404);
      assert(
        ok.length === 1 &&
          gone.length === 1 &&
          gone[0]?.code === "CATEGORY_NOT_FOUND",
        "cat-c-delete-one-winner",
        JSON.stringify(results.map(({ status, code }) => [status, code])),
      );
      const probes = reply.probes;
      assert(
        probes?.getB.status === 404 &&
          probes.getB.code === "CATEGORY_NOT_FOUND" &&
          probes.getC.status === 404 &&
          probes.getC.code === "CATEGORY_NOT_FOUND",
        "deleted-categories-get-404",
        JSON.stringify(probes),
      );
      assert(
        probes.listB === 0 && probes.listC === 0,
        "deleted-categories-list-empty",
        JSON.stringify(probes),
      );
      assert(
        probes.shopBStatus === 200 && probes.shopBLength === 0,
        "deleted-categories-shop-empty",
        JSON.stringify(probes),
      );
      bump(st, "deleteCatC:200");
      bump(st, "deleteCatC:404");
      bump(st, "probeAfterDelete:ok");
      st.deleted.catC = true;
      return;
    }
    if (action.op === "patchCatAEmpty") {
      assert(
        reply.status === 200,
        "cat-a-empty-200",
        `empty patch returned ${reply.status} ${reply.code ?? ""}`,
      );
      assert(
        reply.view?.version === action.version,
        "cat-a-empty-version-unchanged",
        `sent ${action.version}, got ${reply.view?.version ?? -1}`,
      );
      assert(
        JSON.stringify(reply.view) === JSON.stringify(st.writes.catA),
        "cat-a-empty-view-unchanged",
        "empty patch changed the category",
      );
      bump(st, "patchCatAEmpty:200");
      return;
    }
    if (action.op === "deleteCatENewAttribute") {
      assert(
        reply.status === 200,
        "delete-e-new-attr-200",
        `delete new attr returned ${reply.status} ${reply.code ?? ""}`,
      );
      assert(
        reply.view?.attributes.length === 1 &&
          reply.view.attributes[0]?.name.fr ===
            `attr e zero renamed ${suffix}` &&
          reply.view.attributes[0]?.values.length === 2,
        "delete-e-new-attr-shape",
        JSON.stringify(
          reply.view?.attributes.map(({ name, values }) => [
            name,
            values.length,
          ]),
        ),
      );
      bump(st, "deleteCatENewAttribute:200");
      recordView(st, "catE", reply.view, action.version, "delete-e-attr");
      return;
    }
    assert(
      reply.status === 200 &&
        reply.view?.name.fr === `cat a final ${suffix}`,
      "cat-a-final-rename",
      JSON.stringify({ status: reply.status, name: reply.view?.name }),
    );
    bump(st, "renameCatA:200");
    recordView(st, "catA", reply.view, action.version, "cat-a-final");
  },
  check(w) {
    const s = w.snapshots.category;
    const st = w.state;
    const done = st.settledStep ?? 0;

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

    const probes = s.initial.probes;
    assert(
      probes.leakListMatchesOwn &&
        probes.foreignGetStatus === 404 &&
        probes.foreignGetCode === "CATEGORY_NOT_FOUND" &&
        probes.foreignPatchStatus === 404 &&
        probes.foreignPatchCode === "CATEGORY_NOT_FOUND" &&
        probes.foreignDeleteStatus === 404 &&
        probes.foreignDeleteCode === "CATEGORY_NOT_FOUND",
      "foreign-isolation-probes",
      JSON.stringify(probes),
    );
    assert(
      probes.listEsStatus === 404 &&
        probes.listEsCode === "LOCALE_NOT_AVAILABLE" &&
        probes.listNlStatus === 404 &&
        probes.listNlCode === "LOCALE_NOT_AVAILABLE" &&
        probes.shopFrStatus === 200 &&
        probes.shopFrName === `leak ${s.suffix}` &&
        probes.shopEsStatus === 404 &&
        probes.shopEsCode === "STORE_LOCALE_NOT_SERVED",
      "locale-isolation-probes",
      JSON.stringify(probes),
    );

    assert(
      s.orphans.categoryTranslations === 0 &&
        s.orphans.attributeRows === 0 &&
        s.orphans.attributeTranslations === 0 &&
        s.orphans.valueRows === 0 &&
        s.orphans.valueTranslations === 0 &&
        s.orphans.valueLinks === 0,
      "orphan-rows-empty",
      JSON.stringify(s.orphans),
    );

    const createdExists = (st.successes.created ?? 0) >= 1;
    assert(
      s.createdNames.rows === (createdExists ? 2 : 0) &&
        s.createdNames.categories === (createdExists ? 1 : 0),
      "created-translation-rows-exact",
      JSON.stringify(s.createdNames),
    );

    assert(
      s.foreign.exists &&
        s.foreign.version === 1 &&
        s.foreign.nameCount === 1 &&
        s.foreign.attributeCount === 1,
      "foreign-category-untouched",
      JSON.stringify(s.foreign),
    );

    const fixtures: FixtureKey[] = [
      "catA",
      "catB",
      "catC",
      "catE",
      "catLocale",
      "created",
    ];
    for (const key of fixtures) {
      const fixture = s.fixtures[key];
      if (st.deleted[key]) {
        assert(
          !fixture.exists,
          `fixture-deleted-absent-${key}`,
          `${key} still exists after delete`,
        );
        continue;
      }
      if (key === "created" && !createdExists) {
        assert(
          !fixture.exists,
          "created-absent-before-create",
          "created category exists before create succeeded",
        );
        continue;
      }
      assert(
        fixture.exists && fixture.view,
        `fixture-present-${key}`,
        `${key} missing`,
      );
      if (!fixture.view) {
        continue;
      }
      const base = key === "created" ? 0 : s.initial.versions[key];
      const version = base + (st.successes[key] ?? 0);
      assert(
        fixture.view.version === version,
        `fixture-version-exact-${key}`,
        `route ${fixture.view.version}, expected ${version}`,
      );
      const expected =
        st.writes[key] ??
        (key === "created" ? undefined : s.initial.views[key]);
      assert(
        expected !== undefined &&
          JSON.stringify(fixture.view) === JSON.stringify(expected),
        `fixture-view-exact-${key}`,
        `route ${JSON.stringify(fixture.view)}, expected ${JSON.stringify(expected)}`,
      );
    }

    const productDeleted = (st.counts["deleteProductC:200"] ?? 0) >= 1;
    const expectedProducts = productDeleted ? [] : [s.initial.productId];
    assert(
      JSON.stringify(s.productsInCatC) === JSON.stringify(expectedProducts),
      "product-list-category-exact",
      `listing ${JSON.stringify(s.productsInCatC)}, expected ${JSON.stringify(expectedProducts)}`,
    );
    assert(
      s.catCValueLinks === (productDeleted ? 0 : 1),
      "cat-c-value-links-exact",
      `links ${s.catCValueLinks}`,
    );

    for (const key of Object.keys(s.images)) {
      let alive: boolean;
      if (key === "foreign") {
        alive = true;
      } else if (key === "created") {
        alive = createdExists;
      } else {
        alive = !st.deleted[key as FixtureKey];
      }
      assert(
        s.images[key] === (alive ? 1 : 0),
        `image-count-exact-${key}`,
        `image ${key} count ${s.images[key] ?? -1}, alive ${alive}`,
      );
    }

    checkCount(st, done, 1, "create:201", 1, "count-create-one-ok");
    checkCount(st, done, 1, "create:409", 1, "count-create-one-conflict");
    checkCount(st, done, 2, "patchEComplex:200", 1, "count-patch-e-once");
    checkCount(st, done, 3, "patchInvalidRefs:422", 1, "count-invalid-refs-once");
    checkCount(
      st,
      done,
      3,
      "patchInvalidMalformed:422",
      1,
      "count-invalid-malformed-once",
    );
    checkCount(st, done, 4, "patchLastValue:409", 1, "count-last-value-once");
    checkCount(
      st,
      done,
      4,
      "patchDuplicateName:409",
      1,
      "count-duplicate-name-once",
    );
    checkCount(
      st,
      done,
      5,
      "translationLifecycle:200",
      3,
      "count-translation-lifecycle-once",
    );
    checkCount(st, done, 6, "duplicateFr:409", 1, "count-duplicate-fr-once");
    checkCount(st, done, 6, "imageReplace:200", 1, "count-image-replace-once");
    checkCount(st, done, 7, "patchCatARace:200", 1, "count-cat-a-race-ok");
    checkCount(
      st,
      done,
      7,
      "patchCatARace:409",
      1,
      "count-cat-a-race-conflict",
    );
    checkCount(st, done, 8, "catCDelete:400", 1, "count-cat-c-blocked-once");
    checkCount(
      st,
      done,
      8,
      "catCAttrDelete:409",
      1,
      "count-cat-c-attr-delete-once",
    );
    checkCount(st, done, 9, "deleteProductC:200", 1, "count-delete-product-once");
    if (done >= 10) {
      const patchB =
        (st.counts["patchCatB:200"] ?? 0) + (st.counts["patchCatB:404"] ?? 0);
      assert(patchB === 1, "count-patch-cat-b-once", `patch catB ${patchB}`);
    }
    checkCount(st, done, 10, "deleteCatB:200", 1, "count-delete-cat-b-once");
    checkCount(st, done, 11, "deleteCatC:200", 1, "count-cat-c-delete-ok");
    checkCount(st, done, 11, "deleteCatC:404", 1, "count-cat-c-delete-gone");
    checkCount(
      st,
      done,
      11,
      "probeAfterDelete:ok",
      1,
      "count-probe-after-delete-once",
    );
    checkCount(st, done, 12, "patchCatAEmpty:200", 1, "count-cat-a-empty-once");
    checkCount(
      st,
      done,
      13,
      "deleteCatENewAttribute:200",
      1,
      "count-delete-e-attr-once",
    );
    checkCount(st, done, 14, "renameCatA:200", 1, "count-rename-cat-a-once");
  },
});
