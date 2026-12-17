import type { Choice } from "@anomaly/tear/mbt";

import { testDb } from "../tear/harness";
import { installStubs } from "../tear/stubs";

const { treaty } = await import("@elysia/eden");
const { storeRouter } = await import("@rechop/server/modules/stores");
const { productsRouter } = await import("@rechop/server/modules/products");
const mbt = await import("@anomaly/tear/mbt");
const { choice, host, test } = mbt;
const assert: typeof mbt.assert = mbt.assert;
const {
  LOCALE,
  createSessionCookie,
  createTestCategory,
  file,
  mockStripe,
  mockUtapi,
  ownStock,
  randomLowerString,
  translated,
} = await import("../utils/helper");
const { listingDrift, priceListListingDrift, unusedPriceListDrift } =
  await import("../utils/drift");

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
      productId: string;
      variantId: string;
      storeId: string;
      amount: number;
      version: number;
    }
  | { s: "s2"; op: "detach"; storeId: string }
  | {
      s: "s2";
      op: "edit";
      productId: string;
      variantId: string;
      storeId: string;
      amount: number;
      version: number;
    }
  | { s: "s3"; op: "leave"; label: "base" | "sister"; storeId: string }
  | { s: "s4"; op: "remove"; storeId: string; productId: string }
  | {
      s: "s4";
      op: "edit";
      productId: string;
      variantId: string;
      storeId: string;
      amount: number;
      version: number;
    }
  | { s: "s5"; op: "draft"; productId: string; version: number }
  | {
      s: "s5";
      op: "price";
      productId: string;
      variantId: string;
      storeId: string;
      amount: number;
      version: number;
    };

interface Outcome {
  amount: number | null;
  code: string | null;
  kind: string;
  status: number;
}

interface ShelfItem {
  id: string;
  priceMax: number | null;
  priceMin: number | null;
}

interface SharedFixture {
  baseId: string;
  initialPrice: number;
  initialVersion: number;
  name: string;
  productId: string;
  sisterId: string;
  variantId: string;
}

interface SoloFixture {
  initialPrice: number;
  initialVersion: number;
  name: string;
  productId: string;
  storeId: string;
  variantId: string;
}

interface S1Snap {
  actions: Action[];
  baseId: string;
  baseShares: string[];
  baseShelf: ShelfItem[];
  initialPrice: number;
  initialVersion: number;
  outcomes: Outcome[];
  prices: Record<string, number>;
  productId: string;
  sisterId: string;
  sisterShares: string[];
  sisterShelf: ShelfItem[];
  version: number;
}

interface S2Snap {
  actions: Action[];
  baseId: string;
  baseShares: string[];
  baseShelf: ShelfItem[];
  initialPrice: number;
  initialVersion: number;
  outcomes: Outcome[];
  prices: Record<string, number>;
  productId: string;
  sisterId: string;
  sisterShares: string[];
  sisterShelf: ShelfItem[];
  version: number;
}

interface S3Snap {
  actions: Action[];
  baseId: string;
  baseShares: string[];
  baseShelf: ShelfItem[];
  initialPrice: number;
  initialVersion: number;
  outcomes: Outcome[];
  prices: Record<string, number>;
  productId: string;
  sisterId: string;
  sisterShares: string[];
  sisterShelf: ShelfItem[];
  version: number;
}

interface S4Snap {
  actions: Action[];
  assortment: string;
  carried: boolean | null;
  exceptions: number;
  initialPrice: number;
  initialVersion: number;
  listPriceMin: number | null;
  outcomes: Outcome[];
  prices: Record<string, number>;
  productId: string;
  shelf: ShelfItem[];
  storeId: string;
  version: number;
}

interface S5Snap {
  actions: Action[];
  initialPrice: number;
  initialVersion: number;
  outcomes: Outcome[];
  prices: Record<string, number>;
  productId: string;
  productStatus: string;
  shelf: ShelfItem[];
  storeId: string;
  version: number;
}

interface Snap {
  listingDrift: string[];
  priceListListingDrift: { priceListId: string; productId: string }[];
  s1: S1Snap;
  s2: S2Snap;
  s3: S3Snap;
  s4: S4Snap;
  s5: S5Snap;
  unusedPriceListDrift: { id: string }[];
}

interface Reply {
  status: number;
}

interface Trial {
  cache: {
    s1: S1Snap | null;
    s2: S2Snap | null;
    s3: S3Snap | null;
    s4: S4Snap | null;
    s5: S5Snap | null;
  };
  dirty: { s1: boolean; s2: boolean; s3: boolean; s4: boolean; s5: boolean };
  s1: { fx: SharedFixture; actions: Action[]; outcomes: Outcome[] };
  s2: { fx: SharedFixture; actions: Action[]; outcomes: Outcome[] };
  s3: { fx: SharedFixture; actions: Action[]; outcomes: Outcome[] };
  s4: { fx: SoloFixture; actions: Action[]; outcomes: Outcome[] };
  s5: { fx: SoloFixture; actions: Action[]; outcomes: Outcome[] };
}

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

const sortedOutcomes = (outcomes: Outcome[]) =>
  outcomes.toSorted((a, b) =>
    `${a.kind}:${a.status}:${a.amount ?? ""}:${a.code ?? ""}`.localeCompare(
      `${b.kind}:${b.status}:${b.amount ?? ""}:${b.code ?? ""}`,
    ),
  );

const sortedPrices = (prices: Record<string, number>) =>
  Object.fromEntries(
    Object.entries(prices).sort(([a], [b]) => a.localeCompare(b)),
  );

const shelfOf = (
  items: { id: string; priceMin?: number | null; priceMax?: number | null }[],
): ShelfItem[] =>
  items
    .map(({ id, priceMin, priceMax }) => ({
      id,
      priceMin: priceMin ?? null,
      priceMax: priceMax ?? null,
    }))
    .sort((a, b) => a.id.localeCompare(b.id));

const world = host<Trial, Action, Reply, Snap>({
  open: async () => {
    installStubs();

    const baseHandles = Array.from(
      { length: 5 },
      () => `shop-${randomLowerString(10)}`,
    );
    const bases = await Promise.all(
      baseHandles.map(async (handle) => {
        const { data, error } = await adminStores.stores.post({
          name: `Shop ${handle}`,
          handle,
          locales: [LOCALE],
          defaultLocale: LOCALE,
          currency: "EUR",
        });
        if (error || !data) {
          throw new Error(`store create failed: ${error?.status}`);
        }
        return data;
      }),
    );
    const [s1Base, s2Base, s3Base, s4Base, s5Base] = bases;
    if (!(s1Base && s2Base && s3Base && s4Base && s5Base)) {
      throw new Error("missing base store");
    }

    const sisterBases = [s1Base.id, s2Base.id, s3Base.id];
    const sisters = await Promise.all(
      sisterBases.map(async (baseId) => {
        const handle = `shop-${randomLowerString(10)}`;
        const { data, error } = await adminStores.stores.post({
          name: `Shop ${handle}`,
          handle,
          locales: [LOCALE],
          defaultLocale: LOCALE,
          currency: "EUR",
          prices: { shareWith: baseId },
        });
        if (error || !data) {
          throw new Error(`sister store create failed: ${error?.status}`);
        }
        return data;
      }),
    );
    const [s1Sister, s2Sister, s3Sister] = sisters;
    if (!(s1Sister && s2Sister && s3Sister)) {
      throw new Error("missing sister store");
    }

    const productSpecs = [
      { storeId: s1Base.id, amount: 500 },
      { storeId: s2Base.id, amount: 400 },
      { storeId: s3Base.id, amount: 400 },
      { storeId: s4Base.id, amount: 500 },
      { storeId: s5Base.id, amount: 500 },
    ];
    const made = await Promise.all(
      productSpecs.map(async ({ storeId, amount }) => {
        const category = await createTestCategory({ testDb });
        const name = `cumin ${randomLowerString(10)}`;
        const { data, error } = await adminProducts.products.post({
          translations: translated(name),
          status: "PUBLISHED",
          categoryId: category.id,
          images: [{ position: 0, file: file(imagePath) }],
          ...ownStock([
            {
              prices: [{ storeId, amount }],
              inventory: { quantity: 10 },
              attributeValueIds: [],
            },
          ]),
        });
        if (error || !data) {
          throw new Error(`product create failed: ${error?.status}`);
        }
        if (data.kind !== "SINGLE") {
          throw new Error("expected a single product");
        }
        const variant = data.variants[0];
        if (!variant) {
          throw new Error("product without variant");
        }
        return {
          productId: data.id,
          variantId: variant.id,
          name,
          version: data.version,
          amount,
        };
      }),
    );
    const [p1, p2, p3, p4, p5] = made;
    if (!(p1 && p2 && p3 && p4 && p5)) {
      throw new Error("missing product");
    }

    const s1Fx: SharedFixture = {
      baseId: s1Base.id,
      sisterId: s1Sister.id,
      productId: p1.productId,
      variantId: p1.variantId,
      name: p1.name,
      initialVersion: p1.version,
      initialPrice: p1.amount,
    };
    const s2Fx: SharedFixture = {
      baseId: s2Base.id,
      sisterId: s2Sister.id,
      productId: p2.productId,
      variantId: p2.variantId,
      name: p2.name,
      initialVersion: p2.version,
      initialPrice: p2.amount,
    };
    const s3Fx: SharedFixture = {
      baseId: s3Base.id,
      sisterId: s3Sister.id,
      productId: p3.productId,
      variantId: p3.variantId,
      name: p3.name,
      initialVersion: p3.version,
      initialPrice: p3.amount,
    };
    const s4Fx: SoloFixture = {
      storeId: s4Base.id,
      productId: p4.productId,
      variantId: p4.variantId,
      name: p4.name,
      initialVersion: p4.version,
      initialPrice: p4.amount,
    };
    const s5Fx: SoloFixture = {
      storeId: s5Base.id,
      productId: p5.productId,
      variantId: p5.variantId,
      name: p5.name,
      initialVersion: p5.version,
      initialPrice: p5.amount,
    };

    const s1Actions: Action[] = [
      {
        s: "s1",
        op: "edit",
        label: "base",
        productId: p1.productId,
        variantId: p1.variantId,
        storeId: s1Base.id,
        amount: 1100,
        version: p1.version,
      },
      {
        s: "s1",
        op: "edit",
        label: "sister",
        productId: p1.productId,
        variantId: p1.variantId,
        storeId: s1Sister.id,
        amount: 1200,
        version: p1.version,
      },
    ];
    const s2Actions: Action[] = [
      { s: "s2", op: "detach", storeId: s2Sister.id },
      {
        s: "s2",
        op: "edit",
        productId: p2.productId,
        variantId: p2.variantId,
        storeId: s2Base.id,
        amount: 700,
        version: p2.version,
      },
    ];
    const s3Actions: Action[] = [
      { s: "s3", op: "leave", label: "base", storeId: s3Base.id },
      { s: "s3", op: "leave", label: "sister", storeId: s3Sister.id },
    ];
    const s4Actions: Action[] = [
      { s: "s4", op: "remove", storeId: s4Base.id, productId: p4.productId },
      {
        s: "s4",
        op: "edit",
        productId: p4.productId,
        variantId: p4.variantId,
        storeId: s4Base.id,
        amount: 900,
        version: p4.version,
      },
    ];
    const s5Actions: Action[] = [
      { s: "s5", op: "draft", productId: p5.productId, version: p5.version },
      {
        s: "s5",
        op: "price",
        productId: p5.productId,
        variantId: p5.variantId,
        storeId: s5Base.id,
        amount: 800,
        version: p5.version,
      },
    ];

    return {
      s1: { fx: s1Fx, actions: s1Actions, outcomes: [] },
      s2: { fx: s2Fx, actions: s2Actions, outcomes: [] },
      s3: { fx: s3Fx, actions: s3Actions, outcomes: [] },
      s4: { fx: s4Fx, actions: s4Actions, outcomes: [] },
      s5: { fx: s5Fx, actions: s5Actions, outcomes: [] },
      dirty: { s1: true, s2: true, s3: true, s4: true, s5: true },
      cache: { s1: null, s2: null, s3: null, s4: null, s5: null },
    };
  },

  act: async (trial, a) => {
    switch (a.s) {
      case "s1": {
        const { status, error } = await adminProducts
          .products({ id: a.productId })
          .patch(
            {
              variants: {
                update: [
                  {
                    id: a.variantId,
                    prices: {
                      update: [{ storeId: a.storeId, amount: a.amount }],
                    },
                  },
                ],
              },
            },
            { headers: { "x-version": a.version } },
          );
        trial.s1.outcomes.push({
          kind: a.label,
          status,
          code: errorCode(error),
          amount: a.amount,
        });
        trial.dirty.s1 = true;
        return { status };
      }
      case "s2": {
        if (a.op === "detach") {
          const { status, error } = await adminStores
            .stores({ storeId: a.storeId })
            .patch({ prices: { copyFrom: a.storeId } });
          trial.s2.outcomes.push({
            kind: "detach",
            status,
            code: errorCode(error),
            amount: null,
          });
          trial.dirty.s2 = true;
          return { status };
        }
        const { status, error } = await adminProducts
          .products({ id: a.productId })
          .patch(
            {
              variants: {
                update: [
                  {
                    id: a.variantId,
                    prices: {
                      update: [{ storeId: a.storeId, amount: a.amount }],
                    },
                  },
                ],
              },
            },
            { headers: { "x-version": a.version } },
          );
        trial.s2.outcomes.push({
          kind: "edit",
          status,
          code: errorCode(error),
          amount: a.amount,
        });
        trial.dirty.s2 = true;
        return { status };
      }
      case "s3": {
        const { status, error } = await adminStores
          .stores({ storeId: a.storeId })
          .patch({ prices: {} });
        trial.s3.outcomes.push({
          kind: a.label === "base" ? "leave-base" : "leave-sister",
          status,
          code: errorCode(error),
          amount: null,
        });
        trial.dirty.s3 = true;
        return { status };
      }
      case "s4": {
        if (a.op === "remove") {
          const { status, error } = await adminStores
            .stores({ storeId: a.storeId })
            .patch({ products: { remove: [a.productId] } });
          trial.s4.outcomes.push({
            kind: "remove",
            status,
            code: errorCode(error),
            amount: null,
          });
          trial.dirty.s4 = true;
          return { status };
        }
        const { status, error } = await adminProducts
          .products({ id: a.productId })
          .patch(
            {
              variants: {
                update: [
                  {
                    id: a.variantId,
                    prices: {
                      update: [{ storeId: a.storeId, amount: a.amount }],
                    },
                  },
                ],
              },
            },
            { headers: { "x-version": a.version } },
          );
        trial.s4.outcomes.push({
          kind: "edit",
          status,
          code: errorCode(error),
          amount: a.amount,
        });
        trial.dirty.s4 = true;
        return { status };
      }
      case "s5": {
        if (a.op === "draft") {
          const { status, error } = await adminProducts
            .products({ id: a.productId })
            .patch(
              { status: "DRAFT" },
              { headers: { "x-version": a.version } },
            );
          trial.s5.outcomes.push({
            kind: "draft",
            status,
            code: errorCode(error),
            amount: null,
          });
          trial.dirty.s5 = true;
          return { status };
        }
        const { status, error } = await adminProducts
          .products({ id: a.productId })
          .patch(
            {
              variants: {
                update: [
                  {
                    id: a.variantId,
                    prices: {
                      update: [{ storeId: a.storeId, amount: a.amount }],
                    },
                  },
                ],
              },
            },
            { headers: { "x-version": a.version } },
          );
        trial.s5.outcomes.push({
          kind: "price",
          status,
          code: errorCode(error),
          amount: a.amount,
        });
        trial.dirty.s5 = true;
        return { status };
      }
    }
  },

  observe: async (trial) => {
    let s1Snap = trial.cache.s1;
    if (!s1Snap || trial.dirty.s1) {
      const fx = trial.s1.fx;
      const { data: baseStore, error: baseStoreError } = await adminStores
        .stores({ storeId: fx.baseId })
        .get();
      if (baseStoreError || !baseStore) {
        throw new Error(`s1 base store read failed: ${baseStoreError?.status}`);
      }
      const { data: sisterStore, error: sisterStoreError } = await adminStores
        .stores({ storeId: fx.sisterId })
        .get();
      if (sisterStoreError || !sisterStore) {
        throw new Error(
          `s1 sister store read failed: ${sisterStoreError?.status}`,
        );
      }
      const { data: product, error: productError } = await adminProducts
        .products({ id: fx.productId })
        .get({ query: { locale: LOCALE } });
      if (productError || !product) {
        throw new Error(`s1 product read failed: ${productError?.status}`);
      }
      const { data: baseShelfData, error: baseShelfError } = await anyoneStores
        .stores({ storeId: fx.baseId })
        .products.get({ query: { locale: LOCALE, name: fx.name } });
      if (baseShelfError || !baseShelfData) {
        throw new Error(`s1 base shelf failed: ${baseShelfError?.status}`);
      }
      const { data: sisterShelfData, error: sisterShelfError } =
        await anyoneStores
          .stores({ storeId: fx.sisterId })
          .products.get({ query: { locale: LOCALE, name: fx.name } });
      if (sisterShelfError || !sisterShelfData) {
        throw new Error(`s1 sister shelf failed: ${sisterShelfError?.status}`);
      }
      s1Snap = {
        baseId: fx.baseId,
        sisterId: fx.sisterId,
        productId: fx.productId,
        initialVersion: fx.initialVersion,
        initialPrice: fx.initialPrice,
        actions: trial.s1.actions,
        outcomes: sortedOutcomes(trial.s1.outcomes),
        baseShares: baseStore.sharesPricesWith.toSorted(),
        sisterShares: sisterStore.sharesPricesWith.toSorted(),
        prices: sortedPrices(
          (product.variants[0]?.prices ?? {}) as Record<string, number>,
        ),
        version: product.version,
        baseShelf: shelfOf(baseShelfData),
        sisterShelf: shelfOf(sisterShelfData),
      };
      trial.cache.s1 = s1Snap;
      trial.dirty.s1 = false;
    }
    if (!s1Snap) {
      throw new Error("s1 snapshot missing");
    }

    let s2Snap = trial.cache.s2;
    if (!s2Snap || trial.dirty.s2) {
      const fx = trial.s2.fx;
      const { data: baseStore, error: baseStoreError } = await adminStores
        .stores({ storeId: fx.baseId })
        .get();
      if (baseStoreError || !baseStore) {
        throw new Error(`s2 base store read failed: ${baseStoreError?.status}`);
      }
      const { data: sisterStore, error: sisterStoreError } = await adminStores
        .stores({ storeId: fx.sisterId })
        .get();
      if (sisterStoreError || !sisterStore) {
        throw new Error(
          `s2 sister store read failed: ${sisterStoreError?.status}`,
        );
      }
      const { data: product, error: productError } = await adminProducts
        .products({ id: fx.productId })
        .get({ query: { locale: LOCALE } });
      if (productError || !product) {
        throw new Error(`s2 product read failed: ${productError?.status}`);
      }
      const { data: baseShelfData, error: baseShelfError } = await anyoneStores
        .stores({ storeId: fx.baseId })
        .products.get({ query: { locale: LOCALE, name: fx.name } });
      if (baseShelfError || !baseShelfData) {
        throw new Error(`s2 base shelf failed: ${baseShelfError?.status}`);
      }
      const { data: sisterShelfData, error: sisterShelfError } =
        await anyoneStores
          .stores({ storeId: fx.sisterId })
          .products.get({ query: { locale: LOCALE, name: fx.name } });
      if (sisterShelfError || !sisterShelfData) {
        throw new Error(`s2 sister shelf failed: ${sisterShelfError?.status}`);
      }
      s2Snap = {
        baseId: fx.baseId,
        sisterId: fx.sisterId,
        productId: fx.productId,
        initialVersion: fx.initialVersion,
        initialPrice: fx.initialPrice,
        actions: trial.s2.actions,
        outcomes: sortedOutcomes(trial.s2.outcomes),
        baseShares: baseStore.sharesPricesWith.toSorted(),
        sisterShares: sisterStore.sharesPricesWith.toSorted(),
        prices: sortedPrices(
          (product.variants[0]?.prices ?? {}) as Record<string, number>,
        ),
        version: product.version,
        baseShelf: shelfOf(baseShelfData),
        sisterShelf: shelfOf(sisterShelfData),
      };
      trial.cache.s2 = s2Snap;
      trial.dirty.s2 = false;
    }
    if (!s2Snap) {
      throw new Error("s2 snapshot missing");
    }

    let s3Snap = trial.cache.s3;
    if (!s3Snap || trial.dirty.s3) {
      const fx = trial.s3.fx;
      const { data: baseStore, error: baseStoreError } = await adminStores
        .stores({ storeId: fx.baseId })
        .get();
      if (baseStoreError || !baseStore) {
        throw new Error(`s3 base store read failed: ${baseStoreError?.status}`);
      }
      const { data: sisterStore, error: sisterStoreError } = await adminStores
        .stores({ storeId: fx.sisterId })
        .get();
      if (sisterStoreError || !sisterStore) {
        throw new Error(
          `s3 sister store read failed: ${sisterStoreError?.status}`,
        );
      }
      const { data: product, error: productError } = await adminProducts
        .products({ id: fx.productId })
        .get({ query: { locale: LOCALE } });
      if (productError || !product) {
        throw new Error(`s3 product read failed: ${productError?.status}`);
      }
      const { data: baseShelfData, error: baseShelfError } = await anyoneStores
        .stores({ storeId: fx.baseId })
        .products.get({ query: { locale: LOCALE, name: fx.name } });
      if (baseShelfError || !baseShelfData) {
        throw new Error(`s3 base shelf failed: ${baseShelfError?.status}`);
      }
      const { data: sisterShelfData, error: sisterShelfError } =
        await anyoneStores
          .stores({ storeId: fx.sisterId })
          .products.get({ query: { locale: LOCALE, name: fx.name } });
      if (sisterShelfError || !sisterShelfData) {
        throw new Error(`s3 sister shelf failed: ${sisterShelfError?.status}`);
      }
      s3Snap = {
        baseId: fx.baseId,
        sisterId: fx.sisterId,
        productId: fx.productId,
        initialVersion: fx.initialVersion,
        initialPrice: fx.initialPrice,
        actions: trial.s3.actions,
        outcomes: sortedOutcomes(trial.s3.outcomes),
        baseShares: baseStore.sharesPricesWith.toSorted(),
        sisterShares: sisterStore.sharesPricesWith.toSorted(),
        prices: sortedPrices(
          (product.variants[0]?.prices ?? {}) as Record<string, number>,
        ),
        version: product.version,
        baseShelf: shelfOf(baseShelfData),
        sisterShelf: shelfOf(sisterShelfData),
      };
      trial.cache.s3 = s3Snap;
      trial.dirty.s3 = false;
    }
    if (!s3Snap) {
      throw new Error("s3 snapshot missing");
    }

    let s4Snap = trial.cache.s4;
    if (!s4Snap || trial.dirty.s4) {
      const fx = trial.s4.fx;
      const { data: store, error: storeError } = await adminStores
        .stores({ storeId: fx.storeId })
        .get();
      if (storeError || !store) {
        throw new Error(`s4 store read failed: ${storeError?.status}`);
      }
      const { data: product, error: productError } = await adminProducts
        .products({ id: fx.productId })
        .get({ query: { locale: LOCALE } });
      if (productError || !product) {
        throw new Error(`s4 product read failed: ${productError?.status}`);
      }
      const { data: listed, error: listedError } =
        await adminProducts.products.get({
          query: {
            locale: LOCALE,
            storeId: fx.storeId,
            ids: [fx.productId],
            take: 1,
          },
        });
      if (listedError || !listed) {
        throw new Error(`s4 listed read failed: ${listedError?.status}`);
      }
      const item = listed[0];
      const { data: shelfData, error: shelfError } = await anyoneStores
        .stores({ storeId: fx.storeId })
        .products.get({ query: { locale: LOCALE, name: fx.name } });
      if (shelfError || !shelfData) {
        throw new Error(`s4 shelf failed: ${shelfError?.status}`);
      }
      s4Snap = {
        storeId: fx.storeId,
        productId: fx.productId,
        initialVersion: fx.initialVersion,
        initialPrice: fx.initialPrice,
        actions: trial.s4.actions,
        outcomes: sortedOutcomes(trial.s4.outcomes),
        exceptions: store.exceptions,
        assortment: store.assortment,
        carried: item?.carried ?? null,
        listPriceMin: item?.priceMin ?? null,
        prices: sortedPrices(
          (product.variants[0]?.prices ?? {}) as Record<string, number>,
        ),
        version: product.version,
        shelf: shelfOf(shelfData),
      };
      trial.cache.s4 = s4Snap;
      trial.dirty.s4 = false;
    }
    if (!s4Snap) {
      throw new Error("s4 snapshot missing");
    }

    let s5Snap = trial.cache.s5;
    if (!s5Snap || trial.dirty.s5) {
      const fx = trial.s5.fx;
      const { data: product, error: productError } = await adminProducts
        .products({ id: fx.productId })
        .get({ query: { locale: LOCALE } });
      if (productError || !product) {
        throw new Error(`s5 product read failed: ${productError?.status}`);
      }
      const { data: shelfData, error: shelfError } = await anyoneStores
        .stores({ storeId: fx.storeId })
        .products.get({ query: { locale: LOCALE, name: fx.name } });
      if (shelfError || !shelfData) {
        throw new Error(`s5 shelf failed: ${shelfError?.status}`);
      }
      s5Snap = {
        storeId: fx.storeId,
        productId: fx.productId,
        initialVersion: fx.initialVersion,
        initialPrice: fx.initialPrice,
        actions: trial.s5.actions,
        outcomes: sortedOutcomes(trial.s5.outcomes),
        productStatus: product.status,
        prices: sortedPrices(
          (product.variants[0]?.prices ?? {}) as Record<string, number>,
        ),
        version: product.version,
        shelf: shelfOf(shelfData),
      };
      trial.cache.s5 = s5Snap;
      trial.dirty.s5 = false;
    }
    if (!s5Snap) {
      throw new Error("s5 snapshot missing");
    }

    const [listing, priceListListing, unusedPriceList] = await Promise.all([
      listingDrift(testDb),
      priceListListingDrift(testDb),
      unusedPriceListDrift(testDb),
    ]);

    return {
      s1: s1Snap,
      s2: s2Snap,
      s3: s3Snap,
      s4: s4Snap,
      s5: s5Snap,
      listingDrift: listing,
      priceListListingDrift: priceListListing,
      unusedPriceListDrift: unusedPriceList,
    };
  },

  close: () => {},
});

export default test<Action, {}, { world: typeof world }>({
  id: "store-prices-races",
  maxSteps: 16,
  concurrency: 2,
  hosts: { world },
  state: () => ({}),
  choices(w): Choice<Action>[] {
    const s = w.snapshots.world;
    const pending =
      s.s1.outcomes.length < 2
        ? s.s1.actions
        : s.s2.outcomes.length < 2
          ? s.s2.actions
          : s.s3.outcomes.length < 2
            ? s.s3.actions
            : s.s4.outcomes.length < 2
              ? s.s4.actions
              : s.s5.outcomes.length < 2
                ? s.s5.actions
                : [];
    return pending.map((action) => choice<Action>(action));
  },
  act(w, a) {
    w.hosts.world.send(a);
  },
  check(w) {
    const s = w.snapshots.world;

    assert(
      s.listingDrift.length === 0,
      "no-listing-drift",
      `listing drift: ${s.listingDrift.join(",")}`,
    );
    assert(
      s.priceListListingDrift.length === 0,
      "no-price-list-listing-drift",
      `price list listing drift: ${JSON.stringify(s.priceListListingDrift)}`,
    );
    assert(
      s.unusedPriceListDrift.length === 0,
      "no-unused-price-list-drift",
      `unused price list drift: ${s.unusedPriceListDrift.map(({ id }) => id).join(",")}`,
    );
    {
      const x = s.s1;
      for (const outcome of x.outcomes) {
        assert(
          outcome.status === 200 || outcome.status === 409,
          "s1-edit-status",
          `unexpected edit status ${outcome.status}`,
        );
        if (outcome.status === 409) {
          assert(
            outcome.code === "VERSION_CONFLICT",
            "s1-edit-conflict-code",
            `unexpected conflict code ${outcome.code}`,
          );
        }
      }
      const wins = x.outcomes.filter((outcome) => outcome.status === 200);
      assert(wins.length <= 1, "s1-at-most-one-winner", `${wins.length} wins`);
      if (x.outcomes.length > 0) {
        assert(wins.length === 1, "s1-one-winner", `${wins.length} wins`);
      }
      const expected = wins[0]?.amount ?? x.initialPrice;
      assert(
        x.prices[x.baseId] === expected,
        "s1-base-price",
        `base price ${x.prices[x.baseId]}, expected ${expected}`,
      );
      assert(
        x.prices[x.sisterId] === expected,
        "s1-sister-price",
        `sister price ${x.prices[x.sisterId]}, expected ${expected}`,
      );
      assert(
        Object.keys(x.prices).length === 2,
        "s1-two-store-prices",
        `price keys ${Object.keys(x.prices).join(",")}`,
      );
      assert(
        x.version === x.initialVersion + (wins.length > 0 ? 1 : 0),
        "s1-version",
        `version ${x.version}, initial ${x.initialVersion}`,
      );
      assert(
        x.baseShares.includes(x.sisterId),
        "s1-base-shares-sister",
        `base shares ${x.baseShares.join(",")}`,
      );
      assert(
        x.sisterShares.includes(x.baseId),
        "s1-sister-shares-base",
        `sister shares ${x.sisterShares.join(",")}`,
      );
      assert(
        x.baseShelf.length === 1 &&
          x.baseShelf[0]?.id === x.productId &&
          x.baseShelf[0]?.priceMin === expected,
        "s1-base-shelf",
        `base shelf ${JSON.stringify(x.baseShelf)}`,
      );
      assert(
        x.sisterShelf.length === 1 &&
          x.sisterShelf[0]?.id === x.productId &&
          x.sisterShelf[0]?.priceMin === expected,
        "s1-sister-shelf",
        `sister shelf ${JSON.stringify(x.sisterShelf)}`,
      );
    }
    {
      const x = s.s2;
      for (const outcome of x.outcomes) {
        if (outcome.kind === "detach") {
          assert(
            outcome.status === 200,
            "s2-detach-ok",
            `detach status ${outcome.status}`,
          );
        } else {
          assert(
            outcome.status === 200 || outcome.status === 409,
            "s2-edit-status",
            `unexpected edit status ${outcome.status}`,
          );
          if (outcome.status === 409) {
            assert(
              outcome.code === "VERSION_CONFLICT",
              "s2-edit-conflict-code",
              `unexpected conflict code ${outcome.code}`,
            );
          }
        }
      }
      const detaches = x.outcomes.filter(
        (outcome) => outcome.kind === "detach",
      ).length;
      const editWins = x.outcomes.filter(
        (outcome) => outcome.kind === "edit" && outcome.status === 200,
      );
      assert(
        editWins.length <= 1,
        "s2-edit-at-most-one-winner",
        `${editWins.length} edit wins`,
      );
      const expected = editWins.length > 0 ? 700 : x.initialPrice;
      assert(
        x.prices[x.baseId] === expected,
        "s2-base-price",
        `base price ${x.prices[x.baseId]}, expected ${expected}`,
      );
      assert(
        x.prices[x.sisterId] === expected,
        "s2-sister-price",
        `sister price ${x.prices[x.sisterId]}, expected ${expected}`,
      );
      assert(
        Object.keys(x.prices).length === 2,
        "s2-two-store-prices",
        `price keys ${Object.keys(x.prices).join(",")}`,
      );
      assert(
        x.version ===
          x.initialVersion + (detaches > 0 ? 1 : 0) + editWins.length,
        "s2-version",
        `version ${x.version}, initial ${x.initialVersion}, detaches ${detaches}, edits ${editWins.length}`,
      );
      if (detaches === 0) {
        assert(
          x.baseShares.includes(x.sisterId),
          "s2-base-shares-sister",
          `base shares ${x.baseShares.join(",")}`,
        );
        assert(
          x.sisterShares.includes(x.baseId),
          "s2-sister-shares-base",
          `sister shares ${x.sisterShares.join(",")}`,
        );
      } else {
        assert(
          x.baseShares.length === 0,
          "s2-base-alone",
          `base shares ${x.baseShares.join(",")}`,
        );
        assert(
          x.sisterShares.length === 0,
          "s2-sister-alone",
          `sister shares ${x.sisterShares.join(",")}`,
        );
      }
      assert(
        x.baseShelf.length === 1 &&
          x.baseShelf[0]?.id === x.productId &&
          x.baseShelf[0]?.priceMin === expected,
        "s2-base-shelf",
        `base shelf ${JSON.stringify(x.baseShelf)}`,
      );
      assert(
        x.sisterShelf.length === 1 &&
          x.sisterShelf[0]?.id === x.productId &&
          x.sisterShelf[0]?.priceMin === expected,
        "s2-sister-shelf",
        `sister shelf ${JSON.stringify(x.sisterShelf)}`,
      );
    }
    {
      const x = s.s3;
      for (const outcome of x.outcomes) {
        assert(
          outcome.status === 200 || outcome.status === 409,
          "s3-leave-status",
          `unexpected leave status ${outcome.status}`,
        );
        if (outcome.status === 409) {
          assert(
            outcome.code === "STORE_PRICES_SELL_PUBLISHED",
            "s3-leave-conflict-code",
            `unexpected conflict code ${outcome.code}`,
          );
        }
      }
      for (const value of Object.values(x.prices)) {
        assert(
          value === x.initialPrice,
          "s3-price-kept",
          `price ${value}, expected ${x.initialPrice}`,
        );
      }
      if (x.outcomes.length === 0) {
        assert(
          Object.keys(x.prices).length === 2,
          "s3-initial-two-prices",
          `price keys ${Object.keys(x.prices).join(",")}`,
        );
        assert(
          x.baseShares.includes(x.sisterId),
          "s3-base-shares-sister",
          `base shares ${x.baseShares.join(",")}`,
        );
        assert(
          x.sisterShares.includes(x.baseId),
          "s3-sister-shares-base",
          `sister shares ${x.sisterShares.join(",")}`,
        );
        assert(
          x.baseShelf.length === 1 &&
            x.baseShelf[0]?.id === x.productId &&
            x.baseShelf[0]?.priceMin === x.initialPrice,
          "s3-base-shelf-initial",
          `base shelf ${JSON.stringify(x.baseShelf)}`,
        );
        assert(
          x.sisterShelf.length === 1 &&
            x.sisterShelf[0]?.id === x.productId &&
            x.sisterShelf[0]?.priceMin === x.initialPrice,
          "s3-sister-shelf-initial",
          `sister shelf ${JSON.stringify(x.sisterShelf)}`,
        );
      } else {
        assert(
          Object.keys(x.prices).length === 1,
          "s3-one-store-priced",
          `price keys ${Object.keys(x.prices).join(",")}`,
        );
        assert(
          x.baseShares.length === 0,
          "s3-base-alone",
          `base shares ${x.baseShares.join(",")}`,
        );
        assert(
          x.sisterShares.length === 0,
          "s3-sister-alone",
          `sister shares ${x.sisterShares.join(",")}`,
        );
        const shelves = [x.baseShelf, x.sisterShelf].filter(
          (shelf) =>
            shelf.length === 1 &&
            shelf[0]?.id === x.productId &&
            shelf[0]?.priceMin === x.initialPrice,
        );
        assert(
          shelves.length === 1,
          "s3-one-shelf",
          `shelves base=${JSON.stringify(x.baseShelf)} sister=${JSON.stringify(x.sisterShelf)}`,
        );
        const baseOutcomes = x.outcomes.filter(
          (outcome) => outcome.kind === "leave-base",
        );
        const sisterOutcomes = x.outcomes.filter(
          (outcome) => outcome.kind === "leave-sister",
        );
        const baseWins = baseOutcomes.filter(
          (outcome) => outcome.status === 200,
        ).length;
        const sisterWins = sisterOutcomes.filter(
          (outcome) => outcome.status === 200,
        ).length;
        assert(
          !(baseWins > 0 && sisterWins > 0),
          "s3-never-both-leave",
          `base wins ${baseWins}, sister wins ${sisterWins}`,
        );
        if (baseOutcomes.length > 0 && sisterOutcomes.length > 0) {
          assert(
            baseWins > 0 !== sisterWins > 0,
            "s3-one-leave-succeeds",
            `base wins ${baseWins}, sister wins ${sisterWins}`,
          );
        }
      }
      assert(
        x.version === x.initialVersion,
        "s3-version-unchanged",
        `version ${x.version}, initial ${x.initialVersion}`,
      );
    }
    {
      const x = s.s4;
      for (const outcome of x.outcomes) {
        if (outcome.kind === "remove") {
          assert(
            outcome.status === 200,
            "s4-remove-ok",
            `remove status ${outcome.status}`,
          );
        } else {
          assert(
            outcome.status === 200 || outcome.status === 409,
            "s4-edit-status",
            `unexpected edit status ${outcome.status}`,
          );
          if (outcome.status === 409) {
            assert(
              outcome.code === "VERSION_CONFLICT",
              "s4-edit-conflict-code",
              `unexpected conflict code ${outcome.code}`,
            );
          }
        }
      }
      const removed = x.outcomes.some(
        (outcome) => outcome.kind === "remove" && outcome.status === 200,
      );
      const editWins = x.outcomes.filter(
        (outcome) => outcome.kind === "edit" && outcome.status === 200,
      ).length;
      assert(
        editWins <= 1,
        "s4-edit-at-most-one-winner",
        `${editWins} edit wins`,
      );
      const expected = editWins > 0 ? 900 : x.initialPrice;
      assert(
        x.prices[x.storeId] === expected,
        "s4-price",
        `price ${x.prices[x.storeId]}, expected ${expected}`,
      );
      assert(
        Object.keys(x.prices).length === 1,
        "s4-single-price",
        `price keys ${Object.keys(x.prices).join(",")}`,
      );
      assert(
        x.version === x.initialVersion + editWins,
        "s4-version",
        `version ${x.version}, initial ${x.initialVersion}, edits ${editWins}`,
      );
      assert(
        x.exceptions === (removed ? 1 : 0),
        "s4-exceptions",
        `exceptions ${x.exceptions}, removed ${removed}`,
      );
      assert(
        x.assortment === "ALL",
        "s4-assortment-all",
        `assortment ${x.assortment}`,
      );
      assert(
        x.carried === !removed,
        "s4-carried",
        `carried ${x.carried}, removed ${removed}`,
      );
      assert(
        x.listPriceMin === expected,
        "s4-list-price",
        `list price ${x.listPriceMin}, expected ${expected}`,
      );
      if (removed) {
        assert(
          x.shelf.length === 0,
          "s4-shelf-removed",
          `shelf ${JSON.stringify(x.shelf)}`,
        );
      } else {
        assert(
          x.shelf.length === 1 &&
            x.shelf[0]?.id === x.productId &&
            x.shelf[0]?.priceMin === expected,
          "s4-shelf-present",
          `shelf ${JSON.stringify(x.shelf)}`,
        );
      }
    }
    {
      const x = s.s5;
      for (const outcome of x.outcomes) {
        assert(
          outcome.status === 200 || outcome.status === 409,
          "s5-status-expected",
          `unexpected edit status ${outcome.status}`,
        );
        if (outcome.status === 409) {
          assert(
            outcome.code === "VERSION_CONFLICT",
            "s5-conflict-code",
            `unexpected conflict code ${outcome.code}`,
          );
        }
      }
      const wins = x.outcomes.filter((outcome) => outcome.status === 200);
      assert(wins.length <= 1, "s5-at-most-one-winner", `${wins.length} wins`);
      if (x.outcomes.length > 0) {
        assert(wins.length === 1, "s5-one-winner", `${wins.length} wins`);
      }
      if (wins.length === 0) {
        assert(
          x.productStatus === "PUBLISHED",
          "s5-status-initial",
          `status ${x.productStatus}`,
        );
        assert(
          x.prices[x.storeId] === x.initialPrice,
          "s5-price-initial",
          `price ${x.prices[x.storeId]}, expected ${x.initialPrice}`,
        );
        assert(
          x.version === x.initialVersion,
          "s5-version-initial",
          `version ${x.version}, initial ${x.initialVersion}`,
        );
        assert(
          x.shelf.length === 1 &&
            x.shelf[0]?.id === x.productId &&
            x.shelf[0]?.priceMin === x.initialPrice,
          "s5-shelf-initial",
          `shelf ${JSON.stringify(x.shelf)}`,
        );
      } else {
        const winner = wins[0];
        assert(
          x.version === x.initialVersion + 1,
          "s5-version-winner",
          `version ${x.version}, initial ${x.initialVersion}`,
        );
        if (winner?.kind === "draft") {
          assert(
            x.productStatus === "DRAFT",
            "s5-status-winner-draft",
            `status ${x.productStatus}`,
          );
          assert(
            x.prices[x.storeId] === x.initialPrice,
            "s5-price-draft",
            `price ${x.prices[x.storeId]}, expected ${x.initialPrice}`,
          );
          assert(
            x.shelf.length === 0,
            "s5-shelf-draft",
            `shelf ${JSON.stringify(x.shelf)}`,
          );
        } else {
          assert(
            x.productStatus === "PUBLISHED",
            "s5-status-winner-price",
            `status ${x.productStatus}`,
          );
          assert(
            x.prices[x.storeId] === 800,
            "s5-price-winner",
            `price ${x.prices[x.storeId]}, expected 800`,
          );
          assert(
            x.shelf.length === 1 &&
              x.shelf[0]?.id === x.productId &&
              x.shelf[0]?.priceMin === 800,
            "s5-shelf-winner",
            `shelf ${JSON.stringify(x.shelf)}`,
          );
        }
      }
    }
  },
});
