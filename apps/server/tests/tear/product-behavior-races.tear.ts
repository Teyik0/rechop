import type { Choice } from "@anomaly/tear/mbt";

import {
  spiceWorldPriceListId,
  spiceWorldStoreId,
  testDb,
} from "../tear/harness";
import { installStubs } from "../tear/stubs";

const { treaty } = await import("@elysia/eden");
const { collectionRouter } = await import("@rechop/server/modules/collections");
const { productsRouter } = await import("@rechop/server/modules/products");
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
} = await import("../utils/drift");
const {
  LOCALE,
  createSessionCookie,
  createTestCategory,
  file,
  insertProducts,
  insertVariant,
  mockStripe,
  mockUtapi,
  named,
  translated,
} = await import("../utils/helper");
const { refreshListing } = await import(
  "@rechop/server/modules/products/helpers/listing"
);
const { eq, inArray } = await import("drizzle-orm");
const {
  bundleSlotOptionTable,
  bundleSlotTable,
  bundleVariantTranslationTable,
  collectionProductTable,
  imageTable,
  inventoryLevelTable,
  inventoryTable,
  localeTable,
  productSlugRedirectTable,
  productTable,
  productTranslationTable,
  productVariantTable,
  variantInventoryTable,
} = await import("../../drizzle/schema");

await mockStripe();
await mockUtapi();
const cookie = await createSessionCookie(testDb);
const admin = treaty(productsRouter, { headers: { cookie } });
const collectionsAdmin = treaty(collectionRouter, { headers: { cookie } });

const OFFLINE = "de" as const;
const cumin = `${import.meta.dir}/../public/cumin.webp`;
const curcuma = `${import.meta.dir}/../public/curcuma.jpg`;
const MISSING_CATEGORY = "00000000-0000-4000-8000-000000000001";
const MISSING_COLLECTION = "00000000-0000-4000-8000-000000000002";
const MISSING_INVENTORY = "00000000-0000-4000-8000-000000000003";
const MISSING_IMAGE = "00000000-0000-4000-8000-000000000004";
const MISSING_VARIANT = "00000000-0000-4000-8000-000000000005";
const PHASE_COUNT = 15;
const PACK_PRICE = 1500;
const PACK_QTY = 2;
const VARIANT_A_PRICE = 1000;
const UNRESOLVED_CODES = [
  "TRANSLATION_NOT_FOUND",
  "PRODUCT_CATEGORY_NOT_FOUND",
  "PRODUCT_COLLECTION_NOT_FOUND",
  "PRODUCT_STOCK_NOT_FOUND",
  "PRODUCT_IMAGE_NOT_FOUND",
  "PRODUCT_VARIANT_NOT_FOUND",
];
const MAIN_RACE_OPS = [
  "patchTranslationDescription",
  "patchVariantSku",
  "patchPriceB",
  "patchStockA",
  "patchImagesReorder",
  "patchCollectionsSwap",
  "patchDeDescription",
] as const;
type MainRaceOp = (typeof MAIN_RACE_OPS)[number];
type Status = "DRAFT" | "PUBLISHED" | "ARCHIVED";
type BulkKey = "b1" | "b2" | "b3";
const BULK_KEYS: BulkKey[] = ["b1", "b2", "b3"];

const priced = (amount: number) => [
  { storeId: spiceWorldStoreId, amount },
];

type Act =
  | { op: "invalidCreateVariants" }
  | { op: "invalidCreateImages" }
  | { op: "invalidCreatePublishedPrice" }
  | { op: "patchUnresolvedAll"; version: number }
  | { op: "patchTranslationCreateAndRename"; version: number }
  | { op: MainRaceOp; version: number }
  | { op: "publishDraftZero"; version: number }
  | { op: "zeroPublishedPrices"; version: number }
  | { op: "patchVariantsExtend"; version: number }
  | { op: "patchImageCoverInsert"; version: number }
  | { op: "patchImageDeleteGap"; version: number }
  | { op: "bulkSuccess" }
  | { op: "bulkFailure" }
  | { op: "bulkRaceB2"; version: number }
  | { op: "singleRaceB2"; version: number }
  | { op: "deleteMain" }
  | { op: "deletePack" };

interface BulkProblemReply {
  code: string;
  detail?: string;
  id: string;
  version?: number;
}

interface Reply {
  bulkProblems?: BulkProblemReply[];
  bulkUnchanged?: boolean;
  code?: string;
  count?: number;
  disabledCode?: string;
  disabledStatus?: number;
  draftUnchanged?: boolean;
  errorType?: string;
  gone?: boolean;
  ids?: string[];
  idsIncludePack?: boolean;
  imageCount?: number;
  listGone?: boolean;
  packAvailable?: number | null;
  packFromPrice?: number | null;
  packValue?: number | null;
  problemCodes?: string[];
  problemCount?: number;
  property?: string;
  slugMatches?: boolean;
  slugStatus?: number;
  status: number;
  stockAdjust?: number;
  stockQuantity?: number | null;
  subErrorCodes?: string[];
  variantCount?: number;
  version?: number;
  versionsOk?: boolean;
}

interface TranslationModel {
  description: string;
  name: string;
  slug: string;
}

interface VariantModel {
  attributes: string[];
  id: string;
  price: number | null;
  sku: string | null;
  stockInventoryIds: string[];
}

interface MainModel {
  collectionIds: string[];
  deleted: boolean;
  id: string;
  images: { id: string; position: number }[];
  inventories: { id: string; quantity: number }[];
  status: Status;
  translations: Record<string, TranslationModel>;
  variants: VariantModel[];
  version: number;
}

interface PackModel {
  deleted: boolean;
  fromPrice: number | null;
  id: string;
  name: string;
  price: number | null;
  status: Status;
  value: number | null;
  variantId: string;
  version: number;
}

interface BulkModel {
  collectionIds: string[];
  description: string;
  id: string;
  name: string;
  status: Status;
  translations: Record<string, TranslationModel>;
  version: number;
}

interface DraftModel {
  price: number | null;
  status: Status;
  variantCount: number;
  version: number;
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

interface MainResidue {
  collectionProducts: number;
  images: number;
  inventories: number;
  inventoryLevels: number;
  productRows: number;
  redirects: number;
  translations: number;
  variantInventories: number;
  variants: number;
}

interface PackResidue {
  bundleTranslations: number;
  derivedStock: number;
  images: number;
  options: number;
  productRows: number;
  slots: number;
  translations: number;
  variants: number;
}

interface RoundEntry {
  code: string | null;
  op: string;
  status: number;
  version: number | null;
}

interface RoundRecord {
  entries: RoundEntry[];
  phase: number;
}

interface State {
  rounds: Record<string, RoundRecord>;
}

interface Snap {
  actual: { main: MainModel | null };
  drifts: {
    allocation: string[];
    bundleStock: string[];
    cartKey: string[];
    level: string[];
    listing: string[];
    priceList: { priceListId: string; productId: string }[];
  };
  invAId: string | null;
  invalidSaved: number;
  listing: ListingRow | null;
  model: {
    bulk: Record<BulkKey, BulkModel>;
    draft: DraftModel;
    main: MainModel;
    pack: PackModel;
  };
  packListing: ListingRow | null;
  packPriceList: PriceListRow | null;
  packResidue: PackResidue;
  priceList: PriceListRow | null;
  residue: MainResidue;
  suffix: string;
}

interface RouteVariant {
  attributeValues: { id: string }[];
  available?: number | null;
  fromPrice?: Record<string, number>;
  id: string;
  prices: Record<string, number>;
  sku: string | null;
  stock?: { inventoryId: string }[] | null;
  value?: Record<string, number>;
}

interface RouteProduct {
  collectionIds: string[];
  id: string;
  images: { id: string; position: number }[];
  inventories?: { id: string; quantity: number }[];
  kind: string;
  status: Status;
  translations: Record<string, TranslationModel>;
  variants: RouteVariant[];
  version: number;
}

interface Trial {
  attributes: { a0v0: string; a0v1: string; a1v0: string; a1v1: string };
  bulk: Record<BulkKey, BulkModel>;
  categoryId: string;
  collectionId: string;
  draftId: string;
  draftModel: DraftModel;
  foreignValueId: string;
  invAId: string | null;
  invalidNames: { attrs: string; images: string; price: string };
  main: MainModel;
  pack: PackModel;
  suffix: string;
  variantAId: string;
  variantBId: string;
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

const phaseOf = (step: number) => (Math.max(step, 1) - 1) % PHASE_COUNT;

const errorValue = (error: unknown) =>
  ((error as { value?: Record<string, unknown> } | null | undefined)?.value ??
    {}) as Record<string, unknown>;

const problemsFrom = (value: Record<string, unknown>) => {
  const details = value.details as
    | { problems?: { code?: unknown; ids?: unknown }[] }
    | undefined;
  return Array.isArray(details?.problems) ? details.problems : [];
};

const bulkProblemsFrom = (value: Record<string, unknown>) => {
  const details = value.details as
    | {
        products?: {
          code?: unknown;
          detail?: unknown;
          id?: unknown;
          version?: unknown;
        }[];
      }
    | undefined;
  return Array.isArray(details?.products)
    ? details.products.flatMap((problem) =>
        typeof problem.id === "string" && typeof problem.code === "string"
          ? [
              {
                id: problem.id,
                code: problem.code,
                ...(typeof problem.detail === "string" && {
                  detail: problem.detail,
                }),
                ...(typeof problem.version === "number" && {
                  version: problem.version,
                }),
              },
            ]
          : [],
      )
    : [];
};

const subErrorsFrom = (value: Record<string, unknown>) => {
  const details = value.details as
    | { subErrors?: { code?: unknown }[] }
    | undefined;
  return Array.isArray(details?.subErrors)
    ? details.subErrors.flatMap((error) =>
        typeof error.code === "string" ? [error.code] : [],
      )
    : [];
};

const translationMap = (
  raw: Record<string, TranslationModel> | undefined,
): Record<string, TranslationModel> =>
  Object.fromEntries(
    Object.entries(raw ?? {})
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([locale, text]) => [
        locale,
        {
          name: text.name,
          slug: text.slug,
          description: text.description,
        },
      ]),
  );

const modelFromSingle = (
  data: RouteProduct,
  deleted = false,
): MainModel => ({
  id: data.id,
  deleted,
  version: data.version,
  status: data.status,
  translations: translationMap(data.translations),
  variants: data.variants
    .map((variant) => ({
      id: variant.id,
      sku: variant.sku,
      price: variant.prices[spiceWorldStoreId] ?? null,
      attributes: variant.attributeValues
        .map(({ id }) => id)
        .toSorted((a, b) => a.localeCompare(b)),
      stockInventoryIds: (variant.stock ?? []).map(
        ({ inventoryId }) => inventoryId,
      ),
    }))
    .toSorted((a, b) => a.id.localeCompare(b.id)),
  images: data.images
    .map(({ id, position }) => ({ id, position }))
    .toSorted((a, b) => a.position - b.position),
  collectionIds: data.collectionIds.toSorted((a, b) => a.localeCompare(b)),
  inventories: (data.inventories ?? [])
    .map(({ id, quantity }) => ({ id, quantity }))
    .toSorted((a, b) => a.id.localeCompare(b.id)),
});

const packFromRoute = (data: RouteProduct, deleted = false): PackModel => {
  const variant = data.variants[0];
  return {
    id: data.id,
    deleted,
    version: data.version,
    status: data.status,
    name: data.translations[LOCALE]?.name ?? "",
    variantId: variant?.id ?? "",
    price: variant?.prices[spiceWorldStoreId] ?? null,
    fromPrice: variant?.fromPrice?.[spiceWorldStoreId] ?? null,
    value: variant?.value?.[spiceWorldStoreId] ?? null,
  };
};

const bulkFromRoute = (data: RouteProduct): BulkModel => ({
  id: data.id,
  version: data.version,
  status: data.status,
  name: data.translations[LOCALE]?.name ?? "",
  description: data.translations[LOCALE]?.description ?? "",
  translations: translationMap(data.translations),
  collectionIds: data.collectionIds.toSorted((a, b) => a.localeCompare(b)),
});

const draftFromRoute = (data: RouteProduct): DraftModel => ({
  version: data.version,
  status: data.status,
  price: data.variants[0]?.prices[spiceWorldStoreId] ?? null,
  variantCount: data.variants.length,
});

const readProduct = async (id: string) => {
  const { data, status } = await admin
    .products({ id })
    .get({ query: { locale: LOCALE } });
  return status === 200 && data ? (data as unknown as RouteProduct) : null;
};

const zeroMainResidue = (): MainResidue => ({
  productRows: 0,
  translations: 0,
  variants: 0,
  images: 0,
  inventories: 0,
  variantInventories: 0,
  collectionProducts: 0,
  redirects: 0,
  inventoryLevels: 0,
});

const zeroPackResidue = (): PackResidue => ({
  productRows: 0,
  translations: 0,
  variants: 0,
  images: 0,
  slots: 0,
  options: 0,
  derivedStock: 0,
  bundleTranslations: 0,
});

const bulkModelOf = (
  id: string,
  name: string,
  description: string,
): BulkModel => ({
  id,
  version: 1,
  status: "DRAFT",
  name,
  description,
  translations: {
    [LOCALE]: {
      name,
      slug: name.replaceAll(" ", "-"),
      description,
    },
  },
  collectionIds: [],
});

const sameTranslationMaps = (
  left: Record<string, TranslationModel>,
  right: Record<string, TranslationModel>,
) => {
  const leftKeys = Object.keys(left).toSorted();
  const rightKeys = Object.keys(right).toSorted();
  if (leftKeys.length !== rightKeys.length) {
    return false;
  }
  return leftKeys.every((locale, index) => {
    const a = left[locale];
    const b = right[rightKeys[index] ?? ""];
    return (
      locale === rightKeys[index] &&
      a !== undefined &&
      b !== undefined &&
      a.name === b.name &&
      a.slug === b.slug &&
      a.description === b.description
    );
  });
};

const sameMainModel = (actual: MainModel, model: MainModel) => {
  if (
    actual.id !== model.id ||
    actual.version !== model.version ||
    actual.status !== model.status
  ) {
    return false;
  }
  if (!sameTranslationMaps(actual.translations, model.translations)) {
    return false;
  }
  if (
    actual.images.length !== model.images.length ||
    model.images.some(
      (image, index) =>
        actual.images[index]?.id !== image.id ||
        actual.images[index]?.position !== image.position,
    )
  ) {
    return false;
  }
  if (
    actual.collectionIds.join("|") !== model.collectionIds.join("|") ||
    actual.inventories.length !== model.inventories.length
  ) {
    return false;
  }
  if (
    model.inventories.some(
      (inventory, index) =>
        actual.inventories[index]?.id !== inventory.id ||
        actual.inventories[index]?.quantity !== inventory.quantity,
    )
  ) {
    return false;
  }
  if (actual.variants.length !== model.variants.length) {
    return false;
  }
  return model.variants.every((variant, index) => {
    const other = actual.variants[index];
    return (
      other !== undefined &&
      other.id === variant.id &&
      other.sku === variant.sku &&
      other.price === variant.price &&
      other.stockInventoryIds.join("|") ===
        variant.stockInventoryIds.join("|") &&
      other.attributes.join("|") === variant.attributes.join("|")
    );
  });
};

const sameBulkModel = (actual: BulkModel, model: BulkModel) =>
  actual.id === model.id &&
  actual.version === model.version &&
  actual.status === model.status &&
  actual.name === model.name &&
  actual.description === model.description &&
  sameTranslationMaps(actual.translations, model.translations) &&
  actual.collectionIds.join("|") === model.collectionIds.join("|");

const productsHost = host<Trial, Act, Reply, Snap>({
  open: async (ctx) => {
    installStubs();
    const currentTrial = trialSequence;
    trialSequence += 1;
    const suffix = `${suffixOf(ctx.seed)}${lettersOf(currentTrial)}`;

    await testDb.db
      .insert(localeTable)
      .values({ code: OFFLINE, searchConfig: "german", enabled: false })
      .onConflictDoNothing();

    const [category, bulkCategory, foreignCategory] = await Promise.all([
      createTestCategory({
        testDb,
        name: `behavior base ${suffix}`,
        attributeCount: 2,
        attributeValueCount: 2,
      }),
      createTestCategory({
        testDb,
        name: `bulk base ${suffix}`,
        attributeCount: 0,
      }),
      createTestCategory({
        testDb,
        name: `foreign base ${suffix}`,
        attributeCount: 1,
        attributeValueCount: 1,
      }),
    ]);

    const attr0 = category.attributes[0];
    const attr1 = category.attributes[1];
    const a0v0 = attr0?.values[0]?.id;
    const a0v1 = attr0?.values[1]?.id;
    const a1v0 = attr1?.values[0]?.id;
    const a1v1 = attr1?.values[1]?.id;
    const foreignValueId = foreignCategory.attributes[0]?.values[0]?.id;
    if (!(a0v0 && a0v1 && a1v0 && a1v1 && foreignValueId)) {
      throw new Error("fixture category lacks attribute values");
    }

    const createdCollection = await collectionsAdmin.collections.post({
      handle: `behavior-${suffix}`,
      translations: [{ locale: LOCALE, name: `collection ${suffix}` }],
    });
    if (createdCollection.status !== 201 || !createdCollection.data) {
      throw new Error(
        `could not create fixture collection: ${createdCollection.status}`,
      );
    }
    const collectionId = createdCollection.data.id;

    const bulkIds: Record<BulkKey, string> = {
      b1: Bun.randomUUIDv7(),
      b2: Bun.randomUUIDv7(),
      b3: Bun.randomUUIDv7(),
    };
    const bulkNames: Record<BulkKey, string> = {
      b1: `bulk one ${suffix}`,
      b2: `bulk two ${suffix}`,
      b3: `bulk three ${suffix}`,
    };
    const bulkDescriptions: Record<BulkKey, string> = {
      b1: `bulk description one ${suffix}`,
      b2: `bulk description two ${suffix}`,
      b3: `bulk description three ${suffix}`,
    };
    await testDb.db.transaction(async (tx) => {
      await insertProducts(
        tx,
        BULK_KEYS.map((key) => ({
          id: bulkIds[key],
          name: bulkNames[key],
          description: bulkDescriptions[key],
          status: "DRAFT",
          categoryId: bulkCategory.id,
          updatedAt: new Date(),
        })),
      );
      await refreshListing(
        tx,
        BULK_KEYS.map((key) => bulkIds[key]),
      );
    });

    const draftId = Bun.randomUUIDv7();
    await insertProducts(testDb.db, [
      {
        id: draftId,
        name: `draft zero ${suffix}`,
        description: `draft description ${suffix}`,
        status: "DRAFT",
        categoryId: bulkCategory.id,
        updatedAt: new Date(),
      },
    ]);
    await insertVariant(testDb.db, {
      productId: draftId,
      price: 0,
      stock: 5,
      lowStockAt: 0,
      sku: `sku-draft-${suffix}`,
    });

    const createdMain = await admin.products.post({
      translations: translated(`main product ${suffix}`),
      status: "PUBLISHED",
      categoryId: category.id,
      inventories: [
        {
          ref: "main-a",
          name: `stock a ${suffix}`,
          dimension: "COUNT",
          quantity: 7,
        },
        {
          ref: "main-b",
          name: `stock b ${suffix}`,
          dimension: "COUNT",
          quantity: 3,
        },
      ],
      variants: [
        {
          prices: priced(VARIANT_A_PRICE),
          sku: `sku-a-${suffix}`,
          attributeValueIds: [a0v0, a1v0],
          stock: [{ ref: "main-a", quantityPerUnit: 1 }],
        },
        {
          prices: priced(1500),
          sku: `sku-b-${suffix}`,
          attributeValueIds: [a0v1, a1v0],
          stock: [{ ref: "main-b", quantityPerUnit: 1 }],
        },
      ],
      images: [
        { position: 0, file: file(cumin) },
        { position: 1, file: file(curcuma) },
      ],
      collectionIds: [collectionId],
    } as never);
    if (createdMain.status !== 201 || !createdMain.data) {
      throw new Error(`could not create fixture product: ${createdMain.status}`);
    }
    const main = modelFromSingle(
      createdMain.data as unknown as RouteProduct,
    );
    const variantA = main.variants.find(
      ({ attributes }) =>
        attributes.includes(a0v0) && attributes.includes(a1v0),
    );
    const variantB = main.variants.find(
      ({ attributes }) =>
        attributes.includes(a0v1) && attributes.includes(a1v0),
    );
    const invAId = variantA?.stockInventoryIds[0] ?? null;
    if (!(variantA && variantB && invAId)) {
      throw new Error("fixture product lacks expected variants or stock");
    }
    if (
      main.images.length !== 2 ||
      main.images[0]?.position !== 0 ||
      main.images[1]?.position !== 1 ||
      main.collectionIds.join("|") !== collectionId ||
      main.variants.length !== 2 ||
      main.variants.find(({ id }) => id === variantA.id)?.price !==
        VARIANT_A_PRICE
    ) {
      throw new Error("fixture product creation response is not exact");
    }

    const listed = await admin.products.get({
      query: {
        locale: LOCALE,
        ids: [main.id],
        storeId: spiceWorldStoreId,
        take: 10,
      },
    });
    const listRow = (listed.data ?? []).find(({ id }) => id === main.id);
    if (
      listed.status !== 200 ||
      !listRow ||
      listRow.name !== `main product ${suffix}` ||
      listRow.slug !== `main-product-${suffix}` ||
      listRow.status !== "PUBLISHED" ||
      listRow.version !== 1 ||
      listRow.variantCount !== 2 ||
      listRow.priceMin !== VARIANT_A_PRICE ||
      listRow.priceMax !== 1500
    ) {
      throw new Error("fixture product list row does not match");
    }

    const createdPack = await admin.products.post({
      kind: "BUNDLE",
      translations: translated(`pack box ${suffix}`, "pack description"),
      status: "PUBLISHED",
      images: [{ position: 0, file: file(cumin) }],
      variants: [
        {
          prices: priced(PACK_PRICE),
          names: named(`box ${suffix}`),
          slots: [
            {
              quantity: PACK_QTY,
              options: [{ variantId: variantA.id }],
            },
          ],
        },
      ],
    } as never);
    if (createdPack.status !== 201 || !createdPack.data) {
      throw new Error(`could not create fixture pack: ${createdPack.status}`);
    }
    const packData = createdPack.data as unknown as RouteProduct;
    const pack = packFromRoute(packData);
    if (
      pack.price !== PACK_PRICE ||
      pack.fromPrice !== PACK_PRICE ||
      pack.value !== PACK_QTY * VARIANT_A_PRICE ||
      packData.variants[0]?.available !== Math.floor(7 / PACK_QTY)
    ) {
      throw new Error("fixture pack creation response is not exact");
    }

    return {
      suffix,
      categoryId: category.id,
      foreignValueId,
      attributes: { a0v0, a0v1, a1v0, a1v1 },
      collectionId,
      main,
      variantAId: variantA.id,
      variantBId: variantB.id,
      invAId,
      pack,
      draftId,
      draftModel: {
        version: 1,
        status: "DRAFT",
        price: 0,
        variantCount: 1,
      },
      bulk: {
        b1: bulkModelOf(bulkIds.b1, bulkNames.b1, bulkDescriptions.b1),
        b2: bulkModelOf(bulkIds.b2, bulkNames.b2, bulkDescriptions.b2),
        b3: bulkModelOf(bulkIds.b3, bulkNames.b3, bulkDescriptions.b3),
      },
      invalidNames: {
        attrs: `invalid attrs ${suffix}`,
        images: `invalid images ${suffix}`,
        price: `invalid price ${suffix}`,
      },
    };
  },

  act: async (trial, action) => {
    const patchMain = async (body: unknown, version: number) => {
      const { data, error, status } = await admin
        .products({ id: trial.main.id })
        .patch(body as never, { headers: { "x-version": version } });
      const value = errorValue(error);
      if (status === 200 && data) {
        trial.main = modelFromSingle(data as unknown as RouteProduct);
      }
      return {
        status,
        data: data as unknown as RouteProduct | undefined,
        value,
      };
    };

    const patchBulkProduct = async (
      key: BulkKey,
      body: unknown,
      version: number,
    ) => {
      const model = trial.bulk[key];
      const { data, error, status } = await admin
        .products({ id: model.id })
        .patch(body as never, { headers: { "x-version": version } });
      const value = errorValue(error);
      if (status === 200) {
        const fresh = await readProduct(model.id);
        if (fresh) {
          trial.bulk[key] = bulkFromRoute(fresh);
        }
      }
      return {
        status,
        data: data as unknown as RouteProduct | undefined,
        value,
      };
    };

    const versionOf = (result: {
      data?: RouteProduct;
      value: Record<string, unknown>;
    }) =>
      result.data?.version ??
      (typeof result.value.version === "number"
        ? result.value.version
        : undefined);

    const refreshBulkModels = async () => {
      const currentKeys = BULK_KEYS.map((key) => key);
      const fetched = await Promise.all(
        currentKeys.map(async (key) => [
          key,
          await readProduct(trial.bulk[key].id),
        ] as const),
      );
      for (const [key, route] of fetched) {
        if (route) {
          trial.bulk[key] = bulkFromRoute(route);
        }
      }
    };

    switch (action.op) {
      case "invalidCreateVariants": {
        const { error, status } = await admin.products.post({
          translations: translated(trial.invalidNames.attrs, "invalid attrs"),
          status: "DRAFT",
          categoryId: trial.categoryId,
          inventories: [
            {
              ref: "bad",
              name: `bad stock ${trial.suffix}`,
              dimension: "COUNT",
              quantity: 1,
            },
          ],
          variants: [
            {
              prices: priced(100),
              sku: `sku-bad-${trial.suffix}`,
              attributeValueIds: [
                trial.foreignValueId,
                trial.attributes.a0v0,
                trial.attributes.a0v1,
              ],
              stock: [{ ref: "bad", quantityPerUnit: 1 }],
            },
          ],
          images: [{ position: 0, file: file(cumin) }],
        } as never);
        const value = errorValue(error);
        return {
          status,
          code: typeof value.code === "string" ? value.code : undefined,
          subErrorCodes: subErrorsFrom(value),
        };
      }
      case "invalidCreateImages": {
        const { error, status } = await admin.products.post({
          translations: translated(trial.invalidNames.images, "invalid images"),
          status: "DRAFT",
          categoryId: trial.categoryId,
          inventories: [
            {
              ref: "img",
              name: `image stock ${trial.suffix}`,
              dimension: "COUNT",
              quantity: 1,
            },
          ],
          variants: [
            {
              prices: priced(100),
              sku: `sku-img-${trial.suffix}`,
              attributeValueIds: [
                trial.attributes.a0v0,
                trial.attributes.a1v0,
              ],
              stock: [{ ref: "img", quantityPerUnit: 1 }],
            },
          ],
          images: [
            { position: 0, file: file(cumin) },
            { position: 0, file: file(curcuma) },
          ],
        } as never);
        const value = errorValue(error);
        return {
          status,
          code: typeof value.code === "string" ? value.code : undefined,
          errorType: typeof value.type === "string" ? value.type : undefined,
          property:
            typeof value.property === "string" ? value.property : undefined,
        };
      }
      case "invalidCreatePublishedPrice": {
        const { error, status } = await admin.products.post({
          translations: translated(trial.invalidNames.price, "invalid price"),
          status: "PUBLISHED",
          categoryId: trial.categoryId,
          inventories: [
            {
              ref: "price",
              name: `price stock ${trial.suffix}`,
              dimension: "COUNT",
              quantity: 1,
            },
          ],
          variants: [
            {
              prices: priced(0),
              sku: `sku-price-${trial.suffix}`,
              attributeValueIds: [
                trial.attributes.a0v0,
                trial.attributes.a1v0,
              ],
              stock: [{ ref: "price", quantityPerUnit: 1 }],
            },
          ],
          images: [{ position: 0, file: file(cumin) }],
        } as never);
        const value = errorValue(error);
        return {
          status,
          code: typeof value.code === "string" ? value.code : undefined,
        };
      }
      case "patchUnresolvedAll": {
        const { data, error, status } = await admin
          .products({ id: trial.main.id })
          .patch(
            {
              translations: {
                update: [{ locale: OFFLINE, name: `missing ${trial.suffix}` }],
              },
              categoryId: MISSING_CATEGORY,
              collections: { add: [MISSING_COLLECTION] },
              inventories: { delete: [MISSING_INVENTORY] },
              images: { delete: [MISSING_IMAGE] },
              variants: { delete: [MISSING_VARIANT] },
            } as never,
            { headers: { "x-version": action.version } },
          );
        const value = errorValue(error);
        const problems = problemsFrom(value);
        return {
          status,
          code: typeof value.code === "string" ? value.code : undefined,
          problemCount: problems.length,
          problemCodes: problems.flatMap(({ code }) =>
            typeof code === "string" ? [code] : [],
          ),
          version: (data as unknown as RouteProduct | undefined)?.version,
        };
      }
      case "patchTranslationDescription": {
        const result = await patchMain(
          {
            translations: {
              update: [
                {
                  locale: LOCALE,
                  description: `description v${action.version + 1} ${trial.suffix}`,
                },
              ],
            },
          },
          action.version,
        );
        return {
          status: result.status,
          code:
            typeof result.value.code === "string"
              ? result.value.code
              : undefined,
          version: versionOf(result),
        };
      }
      case "patchVariantSku": {
        const result = await patchMain(
          {
            variants: {
              update: [
                {
                  id: trial.variantAId,
                  sku: `sku-a-v${action.version + 1}-${trial.suffix}`,
                },
              ],
            },
          },
          action.version,
        );
        return {
          status: result.status,
          code:
            typeof result.value.code === "string"
              ? result.value.code
              : undefined,
          version: versionOf(result),
        };
      }
      case "patchPriceB": {
        const current =
          trial.main.variants.find(({ id }) => id === trial.variantBId)
            ?.price ?? 0;
        const next =
          current === 1500 ? 2300 : current === 2300 ? 1700 : current + 100;
        const result = await patchMain(
          {
            variants: {
              update: [
                {
                  id: trial.variantBId,
                  prices: { update: priced(next) },
                },
              ],
            },
          },
          action.version,
        );
        return {
          status: result.status,
          code:
            typeof result.value.code === "string"
              ? result.value.code
              : undefined,
          version: versionOf(result),
        };
      }
      case "patchStockA": {
        const current =
          trial.main.inventories.find(({ id }) => id === trial.invAId)
            ?.quantity ?? 0;
        const adjust = current > 2 ? -1 : 1;
        const result = await patchMain(
          {
            inventories: {
              update: [{ id: trial.invAId as string, adjust }],
            },
          },
          action.version,
        );
        return {
          status: result.status,
          code:
            typeof result.value.code === "string"
              ? result.value.code
              : undefined,
          version: versionOf(result),
          stockAdjust: adjust,
          stockQuantity:
            result.status === 200
              ? (trial.main.inventories.find(({ id }) => id === trial.invAId)
                  ?.quantity ?? null)
              : null,
        };
      }
      case "patchImagesReorder": {
        const [first, second] = trial.main.images;
        if (!(first && second)) {
          throw new Error("fixture product has fewer than two images");
        }
        const result = await patchMain(
          {
            images: {
              update: [
                { id: first.id, position: second.position },
                { id: second.id, position: first.position },
              ],
            },
          },
          action.version,
        );
        return {
          status: result.status,
          code:
            typeof result.value.code === "string"
              ? result.value.code
              : undefined,
          version: versionOf(result),
        };
      }
      case "patchCollectionsSwap": {
        const collectionId = trial.collectionId;
        const present = trial.main.collectionIds.includes(collectionId);
        const result = await patchMain(
          {
            collections: present
              ? { remove: [collectionId] }
              : { add: [collectionId] },
          },
          action.version,
        );
        return {
          status: result.status,
          code:
            typeof result.value.code === "string"
              ? result.value.code
              : undefined,
          version: versionOf(result),
        };
      }
      case "patchDeDescription": {
        const result = await patchMain(
          {
            translations: {
              update: [
                {
                  locale: OFFLINE,
                  description: `deutsch v${action.version + 1} ${trial.suffix}`,
                },
              ],
            },
          },
          action.version,
        );
        return {
          status: result.status,
          code:
            typeof result.value.code === "string"
              ? result.value.code
              : undefined,
          version: versionOf(result),
        };
      }
      case "patchTranslationCreateAndRename": {
        const oldSlug =
          trial.main.translations[LOCALE]?.slug ??
          `main-product-${trial.suffix}`;
        const { data, error, status } = await admin
          .products({ id: trial.main.id })
          .patch(
            {
              translations: {
                create: [
                  {
                    locale: OFFLINE,
                    name: `produit ${trial.suffix}`,
                    description: "deutsch",
                  },
                ],
                update: [
                  {
                    locale: LOCALE,
                    name: `renamed product ${trial.suffix}`,
                    description: "renamed description",
                  },
                ],
              },
            } as never,
            { headers: { "x-version": action.version } },
          );
        const value = errorValue(error);
        if (status !== 200 || !data) {
          return {
            status,
            code: typeof value.code === "string" ? value.code : undefined,
            version:
              (data as unknown as RouteProduct | undefined)?.version ??
              (typeof value.version === "number" ? value.version : undefined),
          };
        }
        trial.main = modelFromSingle(data as unknown as RouteProduct);
        const [slugResult, disabledResult] = await Promise.all([
          admin
            .products.slug({ slug: oldSlug })
            .get({ query: { locale: LOCALE } }),
          admin.products({ id: trial.main.id }).get({ query: { locale: OFFLINE } }),
        ]);
        const disabledValue = errorValue(disabledResult.error);
        return {
          status,
          version: trial.main.version,
          slugStatus: slugResult.status,
          slugMatches:
            (slugResult.data as unknown as RouteProduct | undefined)?.id ===
            trial.main.id,
          disabledStatus: disabledResult.status,
          disabledCode:
            typeof disabledValue.code === "string"
              ? disabledValue.code
              : undefined,
        };
      }
      case "publishDraftZero": {
        const { error, status } = await admin
          .products({ id: trial.draftId })
          .patch(
            { status: "PUBLISHED" },
            { headers: { "x-version": action.version } },
          );
        const value = errorValue(error);
        const observed = await readProduct(trial.draftId);
        return {
          status,
          code: typeof value.code === "string" ? value.code : undefined,
          draftUnchanged:
            observed !== null &&
            draftFromRoute(observed).version === trial.draftModel.version &&
            draftFromRoute(observed).status === trial.draftModel.status &&
            draftFromRoute(observed).price === trial.draftModel.price &&
            draftFromRoute(observed).variantCount ===
              trial.draftModel.variantCount,
        };
      }
      case "zeroPublishedPrices": {
        const result = await patchMain(
          {
            variants: {
              update: trial.main.variants.map(({ id }) => ({
                id,
                prices: { update: priced(0) },
              })),
            },
          },
          action.version,
        );
        return {
          status: result.status,
          code:
            typeof result.value.code === "string"
              ? result.value.code
              : undefined,
          version: versionOf(result),
        };
      }
      case "patchVariantsExtend": {
        const result = await patchMain(
          {
            variants: {
              update: [
                {
                  id: trial.variantAId,
                  sku: `sku-a-ext-${trial.suffix}`,
                  attributeValueIds: [
                    trial.attributes.a0v0,
                    trial.attributes.a1v1,
                  ],
                },
                {
                  id: trial.variantBId,
                  sku: `sku-b-ext-${trial.suffix}`,
                },
              ],
              create: [
                {
                  prices: priced(1800),
                  sku: `sku-c-${trial.suffix}`,
                  attributeValueIds: [
                    trial.attributes.a0v1,
                    trial.attributes.a1v1,
                  ],
                  stock: null,
                },
              ],
            },
          },
          action.version,
        );
        return {
          status: result.status,
          code:
            typeof result.value.code === "string"
              ? result.value.code
              : undefined,
          version: versionOf(result),
          variantCount: trial.main.variants.length,
        };
      }
      case "patchImageCoverInsert": {
        const images = trial.main.images;
        const result = await patchMain(
          {
            images: {
              create: [{ position: 0, file: file(curcuma) }],
              update: images.map(({ id }, index) => ({
                id,
                position: index + 1,
              })),
            },
          },
          action.version,
        );
        return {
          status: result.status,
          code:
            typeof result.value.code === "string"
              ? result.value.code
              : undefined,
          version: versionOf(result),
          imageCount: trial.main.images.length,
        };
      }
      case "patchImageDeleteGap": {
        const cover = trial.main.images[0];
        if (!cover) {
          throw new Error("fixture product has no cover image");
        }
        const { error, status } = await admin
          .products({ id: trial.main.id })
          .patch(
            {
              translations: {
                update: [
                  {
                    locale: LOCALE,
                    description: `must not save ${trial.suffix}`,
                  },
                ],
              },
              images: { delete: [cover.id] },
            } as never,
            { headers: { "x-version": action.version } },
          );
        const value = errorValue(error);
        return {
          status,
          code: typeof value.code === "string" ? value.code : undefined,
        };
      }
      case "bulkSuccess": {
        const versionsBefore = Object.fromEntries(
          BULK_KEYS.map((key) => [trial.bulk[key].id, trial.bulk[key].version]),
        ) as Record<string, number>;
        const body = {
          products: [
            {
              id: trial.bulk.b1.id,
              version: trial.bulk.b1.version,
              status: "ARCHIVED",
              translations: {
                create: [
                  {
                    locale: OFFLINE,
                    name: `de eins ${trial.suffix}`,
                    description: "deutsch eins",
                  },
                ],
              },
              collections: { add: [trial.collectionId] },
            },
            {
              id: trial.bulk.b2.id,
              version: trial.bulk.b2.version,
              translations: {
                create: [
                  {
                    locale: OFFLINE,
                    name: `de zwei ${trial.suffix}`,
                    description: "deutsch zwei",
                  },
                ],
              },
              collections: { add: [trial.collectionId] },
            },
            {
              id: trial.bulk.b3.id,
              version: trial.bulk.b3.version,
              status: "ARCHIVED",
              translations: {
                create: [
                  {
                    locale: OFFLINE,
                    name: `de drei ${trial.suffix}`,
                    description: "deutsch drei",
                  },
                ],
              },
            },
          ],
        };
        const { data, error, status } = await admin.products.bulk.patch(
          body as never,
        );
        const value = errorValue(error);
        if (status === 200 && data) {
          await refreshBulkModels();
        }
        const result = data as unknown as
          | { count: number; products: { id: string; version: number }[] }
          | undefined;
        return {
          status,
          count: result?.count,
          versionsOk:
            result?.products.length === BULK_KEYS.length &&
            result.products.every(
              ({ id, version }) => version === (versionsBefore[id] ?? 0) + 1,
            ),
          code: typeof value.code === "string" ? value.code : undefined,
          bulkProblems: bulkProblemsFrom(value),
        };
      }
      case "bulkFailure": {
        const before = { ...trial.bulk };
        const body = {
          products: [
            {
              id: trial.bulk.b1.id,
              version: trial.bulk.b1.version,
              translations: {
                update: [
                  {
                    locale: OFFLINE,
                    description: "should rollback one",
                  },
                ],
              },
              collections: { remove: [trial.collectionId] },
            },
            {
              id: trial.bulk.b2.id,
              version: trial.bulk.b2.version,
              collections: { add: [MISSING_COLLECTION] },
            },
            {
              id: trial.bulk.b3.id,
              version: trial.bulk.b3.version,
              translations: {
                update: [
                  {
                    locale: OFFLINE,
                    description: "should rollback three",
                  },
                ],
              },
            },
          ],
        };
        const { error, status } = await admin.products.bulk.patch(body as never);
        const value = errorValue(error);
        await refreshBulkModels();
        return {
          status,
          code: typeof value.code === "string" ? value.code : undefined,
          bulkProblems: bulkProblemsFrom(value),
          bulkUnchanged: BULK_KEYS.every((key) =>
            sameBulkModel(before[key], trial.bulk[key]),
          ),
        };
      }
      case "bulkRaceB2": {
        const model = trial.bulk.b2;
        const body = {
          products: [
            {
              id: model.id,
              version: action.version,
              status: "ARCHIVED",
              collections: { add: [trial.collectionId] },
            },
          ],
        };
        const { data, error, status } = await admin.products.bulk.patch(
          body as never,
        );
        const value = errorValue(error);
        if (status === 200 && data) {
          const fresh = await readProduct(model.id);
          if (fresh) {
            trial.bulk.b2 = bulkFromRoute(fresh);
          }
        }
        const result = data as unknown as
          | { count: number; products: { id: string; version: number }[] }
          | undefined;
        return {
          status,
          count: result?.count,
          version: result?.products[0]?.version,
          code: typeof value.code === "string" ? value.code : undefined,
          bulkProblems: bulkProblemsFrom(value),
        };
      }
      case "singleRaceB2": {
        const result = await patchBulkProduct(
          "b2",
          {
            translations: {
              update: [
                {
                  locale: LOCALE,
                  description: `single raced ${action.version + 1} ${trial.suffix}`,
                },
              ],
            },
          },
          action.version,
        );
        return {
          status: result.status,
          code:
            typeof result.value.code === "string"
              ? result.value.code
              : undefined,
          version: versionOf(result),
        };
      }
      case "deleteMain": {
        const { error, status } = await admin
          .products({ id: trial.main.id })
          .delete();
        const value = errorValue(error);
        const ids = Array.isArray(value.ids)
          ? value.ids.filter((id): id is string => typeof id === "string")
          : [];
        if (status === 200) {
          trial.main = { ...trial.main, deleted: true };
          const list = await admin.products.get({
            query: {
              locale: LOCALE,
              ids: [trial.main.id],
              take: 10,
            },
          });
          return {
            status,
            ids,
            idsIncludePack: ids.includes(trial.pack.id),
            listGone:
              list.status === 200 &&
              Array.isArray(list.data) &&
              list.data.length === 0,
          };
        }
        return {
          status,
          code: typeof value.code === "string" ? value.code : undefined,
          ids,
          idsIncludePack: ids.includes(trial.pack.id),
        };
      }
      case "deletePack": {
        const { error, status } = await admin
          .products({ id: trial.pack.id })
          .delete();
        const value = errorValue(error);
        if (status === 200) {
          trial.pack = { ...trial.pack, deleted: true };
          const observed = await readProduct(trial.pack.id);
          return { status, gone: observed === null };
        }
        return {
          status,
          code: typeof value.code === "string" ? value.code : undefined,
        };
      }
      default:
        throw new Error("unknown action");
    }
  },

  observe: async (trial) => {
    const mainRoute = await readProduct(trial.main.id);
    const [listing, priceList, packListing, packPriceList] = await Promise.all([
      testDb.db.query.productListing.findFirst({
        where: { productId: trial.main.id },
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
          productId: trial.main.id,
          priceListId: spiceWorldPriceListId,
        },
        columns: {
          priceListId: true,
          variantCount: true,
          priceMin: true,
          priceMax: true,
        },
      }),
      testDb.db.query.productListing.findFirst({
        where: { productId: trial.pack.id },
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
          productId: trial.pack.id,
          priceListId: spiceWorldPriceListId,
        },
        columns: {
          priceListId: true,
          variantCount: true,
          priceMin: true,
          priceMax: true,
        },
      }),
    ]);

    const invalidSaved = await testDb.db.$count(
      productTranslationTable,
      inArray(productTranslationTable.name, Object.values(trial.invalidNames)),
    );

    let residue = zeroMainResidue();
    if (trial.main.deleted) {
      const id = trial.main.id;
      const inventoryIds = trial.main.inventories.map(
        ({ id: inventoryId }) => inventoryId,
      );
      const [
        productRows,
        translations,
        variants,
        images,
        inventories,
        variantInventories,
        collectionProducts,
        redirects,
        inventoryLevels,
      ] = await Promise.all([
        testDb.db.$count(productTable, eq(productTable.id, id)),
        testDb.db.$count(
          productTranslationTable,
          eq(productTranslationTable.productId, id),
        ),
        testDb.db.$count(
          productVariantTable,
          eq(productVariantTable.productId, id),
        ),
        testDb.db.$count(imageTable, eq(imageTable.productId, id)),
        testDb.db.$count(inventoryTable, eq(inventoryTable.productId, id)),
        testDb.db.$count(
          variantInventoryTable,
          eq(variantInventoryTable.productId, id),
        ),
        testDb.db.$count(
          collectionProductTable,
          eq(collectionProductTable.productId, id),
        ),
        testDb.db.$count(
          productSlugRedirectTable,
          eq(productSlugRedirectTable.productId, id),
        ),
        inventoryIds.length
          ? testDb.db.$count(
              inventoryLevelTable,
              inArray(inventoryLevelTable.inventoryId, inventoryIds),
            )
          : Promise.resolve(0),
      ]);
      residue = {
        productRows,
        translations,
        variants,
        images,
        inventories,
        variantInventories,
        collectionProducts,
        redirects,
        inventoryLevels,
      };
    }

    let packResidue = zeroPackResidue();
    if (trial.pack.deleted) {
      const id = trial.pack.id;
      const slots = await testDb.db
        .select({ id: bundleSlotTable.id })
        .from(bundleSlotTable)
        .where(eq(bundleSlotTable.bundleProductId, id));
      const slotIds = slots.map(({ id: slotId }) => slotId);
      const [
        productRows,
        translations,
        variants,
        images,
        slotRows,
        options,
        derivedStock,
        bundleTranslations,
      ] = await Promise.all([
        testDb.db.$count(productTable, eq(productTable.id, id)),
        testDb.db.$count(
          productTranslationTable,
          eq(productTranslationTable.productId, id),
        ),
        testDb.db.$count(
          productVariantTable,
          eq(productVariantTable.productId, id),
        ),
        testDb.db.$count(imageTable, eq(imageTable.productId, id)),
        testDb.db.$count(
          bundleSlotTable,
          eq(bundleSlotTable.bundleProductId, id),
        ),
        slotIds.length
          ? testDb.db.$count(
              bundleSlotOptionTable,
              inArray(bundleSlotOptionTable.slotId, slotIds),
            )
          : Promise.resolve(0),
        testDb.db.$count(
          variantInventoryTable,
          eq(variantInventoryTable.productId, id),
        ),
        testDb.db.$count(
          bundleVariantTranslationTable,
          eq(bundleVariantTranslationTable.productId, id),
        ),
      ]);
      packResidue = {
        productRows,
        translations,
        variants,
        images,
        slots: slotRows,
        options,
        derivedStock,
        bundleTranslations,
      };
    }

    const [
      listingD,
      priceListD,
      cartKeyD,
      levelD,
      allocationD,
      bundleStockD,
    ] = await Promise.all([
      listingDrift(testDb),
      priceListListingDrift(testDb),
      cartKeyDrift(testDb),
      levelDrift(testDb),
      allocationDrift(testDb),
      bundleStockDrift(testDb),
    ]);

    return {
      suffix: trial.suffix,
      model: {
        main: trial.main,
        pack: trial.pack,
        draft: trial.draftModel,
        bulk: trial.bulk,
      },
      actual: {
        main: mainRoute ? modelFromSingle(mainRoute) : null,
      },
      listing: listing ?? null,
      priceList: priceList ?? null,
      packListing: packListing ?? null,
      packPriceList: packPriceList ?? null,
      invalidSaved,
      invAId: trial.invAId,
      residue,
      packResidue,
      drifts: {
        listing: listingD,
        priceList: priceListD,
        cartKey: cartKeyD,
        level: levelD,
        allocation: allocationD,
        bundleStock: bundleStockD,
      },
    };
  },

  close: () => undefined,
});

const checkMain = (s: Snap) => {
  const model = s.model.main;
  if (model.deleted) {
    assert(
      s.actual.main === null,
      "main-deleted-absent",
      "deleted main product is still readable",
    );
    assert(
      s.listing === null,
      "main-deleted-listing-absent",
      `deleted main listing: ${JSON.stringify(s.listing)}`,
    );
    assert(
      s.priceList === null,
      "main-deleted-price-list-absent",
      `deleted main price listing: ${JSON.stringify(s.priceList)}`,
    );
    assert(
      s.residue.productRows === 0 &&
        s.residue.translations === 0 &&
        s.residue.variants === 0 &&
        s.residue.images === 0 &&
        s.residue.inventories === 0 &&
        s.residue.variantInventories === 0 &&
        s.residue.collectionProducts === 0 &&
        s.residue.redirects === 0 &&
        s.residue.inventoryLevels === 0,
      "main-deleted-residue-zero",
      `deleted main residue: ${JSON.stringify(s.residue)}`,
    );
    return;
  }
  assert(s.actual.main !== null, "main-live-present", "live main not readable");
  if (!s.actual.main) {
    return;
  }
  assert(
    sameMainModel(s.actual.main, model),
    "main-get-matches-model",
    `main GET ${JSON.stringify(s.actual.main)} model ${JSON.stringify(model)}`,
  );
  const prices = model.variants.flatMap(({ price }) =>
    price === null ? [] : [price],
  );
  const expectedMin = prices.length ? Math.min(...prices) : null;
  const expectedMax = prices.length ? Math.max(...prices) : null;
  const expectedStock = model.inventories.reduce(
    (sum, { quantity }) => sum + quantity,
    0,
  );
  assert(
    s.listing !== null,
    "main-listing-present",
    "live main has no listing row",
  );
  if (s.listing) {
    assert(
      s.listing.variantCount === model.variants.length,
      "main-listing-variant-count-exact",
      `listing variantCount ${s.listing.variantCount} model ${model.variants.length}`,
    );
    assert(
      s.listing.stockCount === model.inventories.length,
      "main-listing-stock-count-exact",
      `listing stockCount ${s.listing.stockCount} model ${model.inventories.length}`,
    );
    assert(
      s.listing.totalStock === expectedStock,
      "main-listing-total-stock-exact",
      `listing totalStock ${s.listing.totalStock} model ${expectedStock}`,
    );
    assert(
      s.listing.stockState === "in",
      "main-listing-stock-state-in",
      `listing stockState ${s.listing.stockState}`,
    );
    assert(
      s.listing.stockDimension === "COUNT",
      "main-listing-dimension-count",
      `listing dimension ${s.listing.stockDimension}`,
    );
  }
  assert(
    s.priceList !== null,
    "main-price-list-present",
    "live main has no price list row",
  );
  if (s.priceList) {
    assert(
      s.priceList.priceListId === spiceWorldPriceListId,
      "main-price-list-id-exact",
      `price list id ${s.priceList.priceListId}`,
    );
    assert(
      s.priceList.variantCount === model.variants.length,
      "main-price-list-variant-count-exact",
      `price list variantCount ${s.priceList.variantCount} model ${model.variants.length}`,
    );
    assert(
      s.priceList.priceMin === expectedMin,
      "main-price-list-min-exact",
      `price list min ${s.priceList.priceMin} expected ${expectedMin}`,
    );
    assert(
      s.priceList.priceMax === expectedMax,
      "main-price-list-max-exact",
      `price list max ${s.priceList.priceMax} expected ${expectedMax}`,
    );
  }
};

const checkPack = (s: Snap) => {
  const model = s.model.pack;
  if (model.deleted) {
    assert(
      s.packListing === null && s.packPriceList === null,
      "pack-deleted-listings-absent",
      `deleted pack listings: ${JSON.stringify([s.packListing, s.packPriceList])}`,
    );
    assert(
      s.packResidue.productRows === 0 &&
        s.packResidue.translations === 0 &&
        s.packResidue.variants === 0 &&
        s.packResidue.images === 0 &&
        s.packResidue.slots === 0 &&
        s.packResidue.options === 0 &&
        s.packResidue.derivedStock === 0 &&
        s.packResidue.bundleTranslations === 0,
      "pack-deleted-residue-zero",
      `deleted pack residue: ${JSON.stringify(s.packResidue)}`,
    );
    return;
  }
  assert(
    model.status === "PUBLISHED" &&
      model.price === PACK_PRICE &&
      model.fromPrice === PACK_PRICE &&
      model.value === PACK_QTY * VARIANT_A_PRICE,
    "pack-model-exact",
    `pack model ${JSON.stringify(model)}`,
  );
  const stockA =
    s.invAId === null
      ? null
      : (s.model.main.inventories.find(({ id }) => id === s.invAId)
          ?.quantity ?? null);
  assert(
    stockA !== null && Math.floor(stockA / PACK_QTY) > 0,
    "pack-stock-sufficient",
    `stockA ${stockA ?? -1}`,
  );
  assert(
    s.packListing !== null,
    "pack-listing-present",
    "live pack has no listing row",
  );
  if (s.packListing) {
    assert(
      s.packListing.variantCount === 1,
      "pack-listing-variant-count-exact",
      `pack listing variantCount ${s.packListing.variantCount}`,
    );
    assert(
      s.packListing.stockState === "in",
      "pack-listing-stock-state-in",
      `pack listing stockState ${s.packListing.stockState}`,
    );
  }
  assert(
    s.packPriceList !== null,
    "pack-price-list-present",
    "live pack has no price list row",
  );
  if (s.packPriceList) {
    assert(
      s.packPriceList.priceListId === spiceWorldPriceListId &&
        s.packPriceList.variantCount === 1 &&
        s.packPriceList.priceMin === model.fromPrice &&
        s.packPriceList.priceMax === model.fromPrice,
      "pack-price-list-matches-from-price",
      `pack price list ${JSON.stringify(s.packPriceList)} fromPrice ${model.fromPrice}`,
    );
  }
};

const checkBulk = (s: Snap) => {
  for (const key of BULK_KEYS) {
    const model = s.model.bulk[key];
    assert(
      model.version >= 1 &&
        model.translations[LOCALE] !== undefined &&
        new Set(model.collectionIds).size === model.collectionIds.length,
      `bulk-${key}-shape`,
      `bulk ${key} model ${JSON.stringify(model)}`,
    );
  }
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
  assert(
    s.drifts.allocation.length === 0,
    "allocation-drift-empty",
    `allocation drift: ${JSON.stringify(s.drifts.allocation)}`,
  );
  assert(
    s.drifts.bundleStock.length === 0,
    "bundle-stock-drift-empty",
    `bundle stock drift: ${JSON.stringify(s.drifts.bundleStock)}`,
  );
};

const recordEntry = (
  w: { state: State },
  sent: { step: number },
  action: Act,
  reply: Reply,
) => {
  const key = String(sent.step);
  const round = w.state.rounds[key] ?? {
    phase: phaseOf(sent.step),
    entries: [],
  };
  const entry: RoundEntry = {
    op: action.op,
    status: reply.status,
    code: reply.code ?? null,
    version: reply.version ?? null,
  };
  w.state.rounds = {
    ...w.state.rounds,
    [key]: { ...round, entries: [...round.entries, entry] },
  };
};

const expectConflict = (reply: Reply, version: number, name: string) => {
  assert(
    reply.status === 409 && reply.code === "VERSION_CONFLICT",
    `${name}-code`,
    `status ${reply.status} code ${reply.code ?? ""}`,
  );
  assert(
    reply.version === version + 1,
    `${name}-current-version`,
    `conflict version ${reply.version ?? -1} expected ${version + 1}`,
  );
};

export default test<Act, State, { products: typeof productsHost }>({
  id: "product-behavior-races",
  description:
    "Product creation, variants, attributes, images, translations, bulk edits, packs, publish validation and delete stay exact and serialized through real routes.",
  maxSteps: PHASE_COUNT,
  concurrency: 2,
  hosts: { products: productsHost },
  state: () => ({ rounds: {} }),
  choices(w): Choice<Act>[] {
    const s = w.snapshots.products;
    const phase = phaseOf(w.step);
    const mainVersion = s.model.main.version;
    switch (phase) {
      case 0:
        return [
          choice<Act>({ op: "invalidCreateVariants" }),
          choice<Act>({ op: "invalidCreateImages" }),
          choice<Act>({ op: "invalidCreatePublishedPrice" }),
        ];
      case 1:
        return [choice<Act>({ op: "patchUnresolvedAll", version: mainVersion })];
      case 2:
        return [
          choice<Act>({
            op: "patchTranslationCreateAndRename",
            version: mainVersion,
          }),
        ];
      case 3:
        return MAIN_RACE_OPS.map((op) =>
          choice<Act>({ op, version: mainVersion }),
        );
      case 4:
        return [
          choice<Act>({
            op: "publishDraftZero",
            version: s.model.draft.version,
          }),
          choice<Act>({
            op: "zeroPublishedPrices",
            version: mainVersion,
          }),
        ];
      case 5:
        return [
          choice<Act>({ op: "patchVariantsExtend", version: mainVersion }),
        ];
      case 6:
        return MAIN_RACE_OPS.map((op) =>
          choice<Act>({ op, version: mainVersion }),
        );
      case 7:
        return [
          choice<Act>({ op: "patchImageCoverInsert", version: mainVersion }),
        ];
      case 8:
        return [
          choice<Act>({ op: "patchImageDeleteGap", version: mainVersion }),
        ];
      case 9:
        return [choice<Act>({ op: "bulkSuccess" })];
      case 10:
        return [choice<Act>({ op: "bulkFailure" })];
      case 11:
        return [
          choice<Act>({
            op: "bulkRaceB2",
            version: s.model.bulk.b2.version,
          }),
          choice<Act>({
            op: "singleRaceB2",
            version: s.model.bulk.b2.version,
          }),
        ];
      case 12:
        return [choice<Act>({ op: "deleteMain" })];
      case 13:
        return [choice<Act>({ op: "deletePack" })];
      case 14:
        return [choice<Act>({ op: "deleteMain" })];
      default:
        return [];
    }
  },
  act(w, action) {
    w.hosts.products.send(action);
  },
  reply(w, sent, raw) {
    const reply = raw as Reply;
    const action = sent.action as Act;
    recordEntry(w, sent, action, reply);
    const phase = phaseOf(sent.step);
    switch (action.op) {
      case "invalidCreateVariants":
        assert(
          reply.status === 400 && reply.code === "VARIANTS_VALIDATION_FAILED",
          "invalid-create-variants-400",
          `status ${reply.status} code ${reply.code ?? ""}`,
        );
        assert(
          reply.subErrorCodes?.includes("ATTRIBUTE_VALUE_NOT_IN_CATEGORY") ===
            true && reply.subErrorCodes.includes("ATTRIBUTE_VALUED_TWICE"),
          "invalid-create-variants-sub-errors",
          `subErrors ${JSON.stringify(reply.subErrorCodes)}`,
        );
        return;
      case "invalidCreateImages":
        assert(
          reply.status === 422 && reply.property === "/images",
          "invalid-create-images-422",
          `status ${reply.status} property ${reply.property ?? ""}`,
        );
        return;
      case "invalidCreatePublishedPrice":
        assert(
          reply.status === 400 && reply.code === "PUBLISH_PRICE_REQUIRED",
          "invalid-create-published-price-400",
          `status ${reply.status} code ${reply.code ?? ""}`,
        );
        return;
      case "patchUnresolvedAll":
        assert(
          reply.status === 422 && reply.code === "PATCH_REJECTED",
          "unresolved-422",
          `status ${reply.status} code ${reply.code ?? ""}`,
        );
        assert(
          reply.problemCount === UNRESOLVED_CODES.length,
          "unresolved-problem-count",
          `problems ${reply.problemCount ?? -1}`,
        );
        for (const code of UNRESOLVED_CODES) {
          assert(
            reply.problemCodes?.includes(code) === true,
            `unresolved-problem-${code}`,
            `missing ${code} in ${JSON.stringify(reply.problemCodes)}`,
          );
        }
        return;
      case "patchTranslationCreateAndRename":
        if (reply.status === 409) {
          expectConflict(reply, action.version, "translation-create");
          return;
        }
        assert(
          reply.status === 200,
          "translation-create-200",
          `status ${reply.status} code ${reply.code ?? ""}`,
        );
        assert(
          reply.version === action.version + 1,
          "translation-create-version",
          `version ${reply.version ?? -1}`,
        );
        assert(
          reply.slugStatus === 200 && reply.slugMatches === true,
          "translation-old-slug-redirect",
          `slug ${reply.slugStatus ?? -1} matches ${String(reply.slugMatches)}`,
        );
        assert(
          reply.disabledStatus === 404 &&
            reply.disabledCode === "LOCALE_NOT_AVAILABLE",
          "translation-disabled-locale-unavailable",
          `disabled ${reply.disabledStatus ?? -1} ${reply.disabledCode ?? ""}`,
        );
        return;
      case "publishDraftZero":
        assert(
          reply.status === 400 && reply.code === "PUBLISH_PRICE_REQUIRED",
          "publish-draft-zero-400",
          `status ${reply.status} code ${reply.code ?? ""}`,
        );
        assert(
          reply.draftUnchanged === true,
          "publish-draft-zero-unchanged",
          "draft zero changed after rejected publish",
        );
        return;
      case "zeroPublishedPrices":
        if (reply.status === 409) {
          expectConflict(reply, action.version, "zero-published-prices");
          return;
        }
        assert(
          reply.status === 200 && reply.code === undefined,
          "zero-published-prices-200",
          `status ${reply.status} code ${reply.code ?? ""}`,
        );
        assert(
          reply.version === action.version + 1,
          "zero-published-prices-version",
          `version ${reply.version ?? -1}`,
        );
        return;
      case "patchVariantsExtend":
        if (reply.status === 409) {
          expectConflict(reply, action.version, "variants-extend");
          return;
        }
        assert(
          reply.status === 200,
          "variants-extend-200",
          `status ${reply.status} code ${reply.code ?? ""}`,
        );
        assert(
          reply.version === action.version + 1,
          "variants-extend-version",
          `version ${reply.version ?? -1}`,
        );
        assert(
          reply.variantCount === 3,
          "variants-extend-count",
          `variantCount ${reply.variantCount ?? -1}`,
        );
        return;
      case "patchImageCoverInsert":
        if (reply.status === 409) {
          expectConflict(reply, action.version, "image-insert");
          return;
        }
        assert(
          reply.status === 200,
          "image-insert-200",
          `status ${reply.status} code ${reply.code ?? ""}`,
        );
        assert(
          reply.version === action.version + 1,
          "image-insert-version",
          `version ${reply.version ?? -1}`,
        );
        assert(
          reply.imageCount === 3,
          "image-insert-count",
          `imageCount ${reply.imageCount ?? -1}`,
        );
        return;
      case "patchImageDeleteGap":
        assert(
          reply.status === 422 && reply.code === "INVALID_IMAGE_POSITIONS",
          "image-gap-422",
          `status ${reply.status} code ${reply.code ?? ""}`,
        );
        return;
      case "bulkSuccess":
        if (reply.status === 422) {
          assert(
            reply.code === "BULK_PRODUCTS_REJECTED" &&
              reply.bulkProblems?.length === BULK_KEYS.length &&
              reply.bulkProblems.every(
                ({ code }) => code === "VERSION_CONFLICT",
              ),
            "bulk-success-conflict",
            `status ${reply.status} code ${reply.code ?? ""} problems ${JSON.stringify(reply.bulkProblems)}`,
          );
          return;
        }
        assert(
          reply.status === 200 && reply.count === 3 && reply.versionsOk === true,
          "bulk-success-200",
          `status ${reply.status} count ${reply.count ?? -1} versionsOk ${String(reply.versionsOk)}`,
        );
        return;
      case "bulkFailure":
        assert(
          reply.status === 422 &&
            reply.code === "BULK_PRODUCTS_REJECTED" &&
            reply.bulkProblems?.length === 1 &&
            reply.bulkProblems[0]?.code === "PRODUCT_COLLECTION_NOT_FOUND" &&
            reply.bulkProblems[0].detail?.includes(MISSING_COLLECTION) === true,
          "bulk-failure-422",
          `status ${reply.status} code ${reply.code ?? ""} problems ${JSON.stringify(reply.bulkProblems)}`,
        );
        assert(
          reply.bulkUnchanged === true,
          "bulk-failure-rollback",
          "bulk failure saved part of the batch",
        );
        return;
      case "bulkRaceB2":
        if (reply.status === 422) {
          assert(
            reply.code === "BULK_PRODUCTS_REJECTED" &&
              reply.bulkProblems?.length === 1 &&
              reply.bulkProblems[0]?.code === "VERSION_CONFLICT" &&
              reply.bulkProblems[0].version === action.version + 1,
            "bulk-race-conflict",
            `status ${reply.status} code ${reply.code ?? ""} problems ${JSON.stringify(reply.bulkProblems)}`,
          );
          return;
        }
        assert(
          reply.status === 200 && reply.version === action.version + 1,
          "bulk-race-200",
          `status ${reply.status} version ${reply.version ?? -1}`,
        );
        return;
      case "singleRaceB2":
        if (reply.status === 409) {
          expectConflict(reply, action.version, "single-race");
          return;
        }
        assert(
          reply.status === 200 && reply.version === action.version + 1,
          "single-race-200",
          `status ${reply.status} version ${reply.version ?? -1}`,
        );
        return;
      case "deleteMain":
        if (reply.status === 404) {
          assert(
            reply.code === "PRODUCT_NOT_FOUND",
            "delete-main-404-code",
            `404 code ${reply.code ?? ""}`,
          );
          return;
        }
        if (phase === 12) {
          assert(
            reply.status === 409 && reply.code === "PRODUCT_IN_BUNDLE",
            "delete-main-in-bundle",
            `status ${reply.status} code ${reply.code ?? ""}`,
          );
          assert(
            reply.idsIncludePack === true,
            "delete-main-in-bundle-ids",
            `ids ${JSON.stringify(reply.ids)}`,
          );
          return;
        }
        assert(
          reply.status === 200 && reply.listGone === true,
          "delete-main-200",
          `status ${reply.status} listGone ${String(reply.listGone)}`,
        );
        return;
      case "deletePack":
        if (reply.status === 404) {
          assert(
            reply.code === "PRODUCT_NOT_FOUND",
            "delete-pack-404-code",
            `404 code ${reply.code ?? ""}`,
          );
          return;
        }
        assert(
          reply.status === 200 && reply.gone === true,
          "delete-pack-200",
          `status ${reply.status} gone ${String(reply.gone)}`,
        );
        return;
      default: {
        const isRace = phase === 3 || phase === 6;
        if (!isRace) {
          throw new Error(`unexpected action ${action.op}`);
        }
        if (reply.status === 409) {
          expectConflict(reply, action.version, "main-race");
          return;
        }
        assert(
          reply.status === 200 && reply.version === action.version + 1,
          "main-race-200",
          `status ${reply.status} version ${reply.version ?? -1}`,
        );
      }
    }
  },
  check(w) {
    const s = w.snapshots.products;
    checkDrifts(s);
    assert(
      s.invalidSaved === 0,
      "invalid-creations-not-saved",
      `${s.invalidSaved} invalid product names were saved`,
    );
    checkMain(s);
    checkPack(s);
    checkBulk(s);
    if (w.step === 0) {
      return;
    }
    const round = w.state.rounds[String(w.step)];
    const phase = phaseOf(w.step);
    const entries = round?.entries ?? [];
    const statuses = entries.map(({ status }) => status).toSorted((a, b) => a - b);
    assert(
      entries.length >= 1 && entries.length <= 2,
      `phase-${phase}-entries`,
      `entries ${entries.length}`,
    );
    const ok = entries.filter(({ status }) => status === 200).length;
    const conflicts = entries.filter(
      ({ status, code }) => status === 409 && code === "VERSION_CONFLICT",
    ).length;
    if (phase === 0) {
      assert(
        entries.every(({ status }) => status >= 400 && status < 500),
        "phase-0-invalid-rejected",
        `round ${JSON.stringify(entries)}`,
      );
    } else if (phase === 1) {
      assert(
        entries.every(
          ({ status, code }) => status === 422 && code === "PATCH_REJECTED",
        ),
        "phase-1-unresolved-rejected",
        `round ${JSON.stringify(entries)}`,
      );
    } else if (phase === 2 || phase === 3 || phase === 5 || phase === 6 || phase === 7) {
      assert(
        ok === 1 && conflicts === entries.length - 1,
        `phase-${phase}-single-winner`,
        `round ${JSON.stringify(entries)}`,
      );
    } else if (phase === 4) {
      const zeroEntries = entries.filter(
        ({ op }) => op === "zeroPublishedPrices",
      );
      const zeroOk = zeroEntries.filter(({ status }) => status === 200).length;
      const zeroConflicts = zeroEntries.filter(
        ({ status, code }) =>
          status === 409 && code === "VERSION_CONFLICT",
      ).length;
      assert(
        entries.every(
          ({ op, status, code }) =>
            (op === "publishDraftZero" &&
              status === 400 &&
              code === "PUBLISH_PRICE_REQUIRED") ||
            op === "zeroPublishedPrices",
        ),
        "phase-4-publish-outcomes",
        `round ${JSON.stringify(entries)}`,
      );
      assert(
        zeroEntries.length === 0 ||
          (zeroOk === 1 && zeroConflicts === zeroEntries.length - 1),
        "phase-4-zero-prices-single-winner",
        `round ${JSON.stringify(entries)}`,
      );
    } else if (phase === 8) {
      assert(
        entries.every(
          ({ status, code }) =>
            status === 422 && code === "INVALID_IMAGE_POSITIONS",
        ),
        "phase-8-image-gap-rejected",
        `round ${JSON.stringify(entries)}`,
      );
    } else if (phase === 9) {
      assert(
        ok === 1 &&
          entries.filter(({ status }) => status === 422).length ===
            entries.length - 1,
        "phase-9-bulk-single-winner",
        `round ${JSON.stringify(entries)}`,
      );
    } else if (phase === 10) {
      assert(
        entries.every(
          ({ status, code }) =>
            status === 422 && code === "BULK_PRODUCTS_REJECTED",
        ),
        "phase-10-bulk-failure-rejected",
        `round ${JSON.stringify(entries)}`,
      );
    } else if (phase === 11) {
      assert(
        ok === 1 &&
          entries.filter(({ status }) => status !== 200).length ===
            entries.length - 1,
        "phase-11-bulk-single-winner",
        `round ${JSON.stringify(entries)}`,
      );
    } else if (phase === 12) {
      assert(
        entries.every(
          ({ status, code }) =>
            status === 409 && code === "PRODUCT_IN_BUNDLE",
        ),
        "phase-12-delete-in-bundle",
        `round ${JSON.stringify(entries)}`,
      );
    } else if (phase === 13 || phase === 14) {
      assert(
        ok === 1 &&
          statuses.filter((status) => status === 404).length ===
            entries.length - 1,
        `phase-${phase}-delete-once`,
        `round ${JSON.stringify(entries)}`,
      );
    }
  },
});
