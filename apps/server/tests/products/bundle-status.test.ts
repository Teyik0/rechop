import { describe, expect, it } from "bun:test";

import { treaty } from "@elysia/eden";
import { productsRouter } from "@spice-world/server/modules/products";
import type * as ProductModel from "@spice-world/server/modules/products/model";
import { adminView } from "@spice-world/server/modules/products/model";

import { testDb } from "../setup";
import {
  createSessionCookie,
  createTestVariant,
  expectDefined,
  expectNoDrift,
  file,
  LOCALE,
  mockUtapi,
  named,
  randomLowerString,
  translated,
} from "../utils/helper";

await mockUtapi();
const headers = { cookie: await createSessionCookie(testDb) };
const api = treaty(productsRouter, { headers });
const cumin = `${import.meta.dir}/../public/cumin.webp`;

type Status = ProductModel.productStatus;

const read = async (id: string) => {
  const { data } = await api
    .products({ id })
    .get({ query: { locale: LOCALE } });
  expectDefined(data);
  return adminView(data);
};

const box = (variantIds: string[]): ProductModel.bundleVariantCreate => ({
  price: 1500,
  names: named("gift box"),
  slots: variantIds.map((variantId) => ({
    quantity: 1,
    options: [{ variantId }],
  })),
});

const postPack = (variantIds: string[], status: Status) =>
  api.products.post({
    kind: "BUNDLE",
    translations: translated(`pack ${randomLowerString(8)}`),
    status,
    images: [{ position: 0, file: file(cumin) }],
    variants: [box(variantIds)],
  });

const pack = async (variantIds: string[], status: Status) => {
  const { data, error } = await postPack(variantIds, status);
  expect(error).toBeNull();
  expectDefined(data);
  return data.id;
};

const setStatus = async (id: string, status: Status) => {
  const product = await read(id);
  return await api
    .products({ id })
    .patch({ status }, { headers: { "x-version": product.version } });
};

const moved = async (id: string, status: Status) => {
  const { error } = await setStatus(id, status);
  expect(error).toBeNull();
};

const bulk = async (changes: [string, Status][]) =>
  await api.products.bulk.patch({
    products: await Promise.all(
      changes.map(async ([id, status]) => ({
        id,
        version: (await read(id)).version,
        status,
      })),
    ),
  });

const bulkProblem = (id: string, code: string) => ({
  status: 422,
  value: {
    code: "BULK_PRODUCTS_REJECTED",
    details: { products: [{ id, code }] },
  },
});

const component = async (status: Status = "PUBLISHED") => {
  const variant = await createTestVariant(testDb, {
    status: status === "ARCHIVED" ? "PUBLISHED" : status,
  });
  if (status === "ARCHIVED") {
    await moved(variant.productId, "ARCHIVED");
  }
  return variant;
};

describe.concurrent("Statuses of packs and the products they hold", () => {
  it("puts a draft product in a draft pack", async () => {
    const draft = await component("DRAFT");
    const id = await pack([draft.id], "DRAFT");
    expect(await read(id)).toMatchObject({ status: "DRAFT" });
  });

  it("never puts an archived product in a pack, whatever the pack's status", async () => {
    const [archived, other] = await Promise.all([
      component("ARCHIVED"),
      component(),
    ]);
    for (const status of ["DRAFT", "PUBLISHED", "ARCHIVED"] as const) {
      // biome-ignore lint/performance/noAwaitInLoops: each status posts its own pack
      const { error } = await postPack([archived.id], status);
      expect(error).toMatchObject({
        status: 409,
        value: { code: "BUNDLE_COMPONENT_ARCHIVED", ids: [archived.productId] },
      });
    }

    const id = await pack([other.id], "DRAFT");
    const current = await read(id);
    const { error } = await api
      .products({ id })
      .patch(
        { variants: { create: [box([archived.id])] } },
        { headers: { "x-version": current.version } },
      );
    expect(error).toMatchObject({
      status: 409,
      value: { code: "BUNDLE_COMPONENT_ARCHIVED", ids: [archived.productId] },
    });
    expect(error?.value).toMatchObject({
      detail: expect.stringContaining("unarchive"),
    });
  });

  it("publishes a pack or unpublishes a product it holds, never both at once", async () => {
    await Promise.all(
      Array.from({ length: 4 }, async () => {
        const held = await component();
        const id = await pack([held.id], "DRAFT");
        const [bundle, product] = await Promise.all([
          read(id),
          read(held.productId),
        ]);
        const [published, unpublished] = await Promise.all([
          api
            .products({ id })
            .patch(
              { status: "PUBLISHED" },
              { headers: { "x-version": bundle.version } },
            ),
          api
            .products({ id: held.productId })
            .patch(
              { status: "DRAFT" },
              { headers: { "x-version": product.version } },
            ),
        ]);
        const after = await Promise.all([read(id), read(held.productId)]);
        if (published.error) {
          expect(unpublished.error).toBeNull();
          expect(published.error).toMatchObject({
            status: 409,
            value: { code: "BUNDLE_COMPONENT_UNPUBLISHED" },
          });
          expect(after.map(({ status }) => status)).toEqual(["DRAFT", "DRAFT"]);
        } else {
          expect(unpublished.error).toMatchObject({
            status: 409,
            value: { code: "PRODUCT_IN_BUNDLE", ids: [id] },
          });
          expect(after.map(({ status }) => status)).toEqual([
            "PUBLISHED",
            "PUBLISHED",
          ]);
        }
      }),
    );
    await expectNoDrift(testDb);
  });

  it("unpublishes a product that only draft or archived packs hold", async () => {
    const [first, second] = await Promise.all([component(), component()]);
    const [draft, archived] = await Promise.all([
      pack([first.id, second.id], "DRAFT"),
      pack([first.id], "ARCHIVED"),
    ]);
    await moved(first.productId, "DRAFT");
    expect(await read(first.productId)).toMatchObject({ status: "DRAFT" });

    const { status } = await bulk([[second.productId, "DRAFT"]]);
    expect(status).toBe(200);
    expect(await read(draft)).toMatchObject({ status: "DRAFT" });
    expect(await read(archived)).toMatchObject({ status: "ARCHIVED" });
    await expectNoDrift(testDb);
  });

  it("archives a product only once every pack holding it is archived", async () => {
    const [held, alone] = await Promise.all([component(), component()]);
    const draft = await pack([held.id], "DRAFT");
    const { error } = await setStatus(held.productId, "ARCHIVED");
    expect(error).toMatchObject({
      status: 409,
      value: { code: "PRODUCT_IN_BUNDLE", ids: [draft] },
    });
    const { error: bulked } = await bulk([[held.productId, "ARCHIVED"]]);
    expect(bulked).toMatchObject(
      bulkProblem(held.productId, "PRODUCT_IN_BUNDLE"),
    );

    await moved(draft, "ARCHIVED");
    await moved(held.productId, "ARCHIVED");
    expect(await read(held.productId)).toMatchObject({ status: "ARCHIVED" });

    const archivedPack = await pack([alone.id], "PUBLISHED");
    const { status } = await bulk([
      [alone.productId, "ARCHIVED"],
      [archivedPack, "ARCHIVED"],
    ]);
    expect(status).toBe(200);

    const { error: deleted } = await api
      .products({ id: held.productId })
      .delete();
    expect(deleted).toMatchObject({
      status: 409,
      value: { code: "PRODUCT_IN_BUNDLE", ids: [draft] },
    });
  });

  it("takes a pack out of the archive only once its products are", async () => {
    const held = await component();
    const id = await pack([held.id], "ARCHIVED");
    await moved(held.productId, "ARCHIVED");

    for (const status of ["DRAFT", "PUBLISHED"] as const) {
      // biome-ignore lint/performance/noAwaitInLoops: each status reads the same pack
      const { error } = await setStatus(id, status);
      expect(error).toMatchObject({
        status: 409,
        value: { code: "BUNDLE_COMPONENT_ARCHIVED", ids: [held.productId] },
      });
      const { error: bulked } = await bulk([[id, status]]);
      expect(bulked).toMatchObject(
        bulkProblem(id, "BUNDLE_COMPONENT_ARCHIVED"),
      );
    }

    const { status } = await bulk([
      [id, "PUBLISHED"],
      [held.productId, "PUBLISHED"],
    ]);
    expect(status).toBe(200);
    expect(await read(id)).toMatchObject({ status: "PUBLISHED" });
    expect(await read(held.productId)).toMatchObject({ status: "PUBLISHED" });
    await expectNoDrift(testDb);
  });

  it("switches bundleOnly while a published pack holds the variant", async () => {
    const held = await component();
    await pack([held.id], "PUBLISHED");
    for (const bundleOnly of [true, false]) {
      // biome-ignore lint/performance/noAwaitInLoops: each switch reads the version the last one wrote
      const product = await read(held.productId);
      const { data, error } = await api
        .products({ id: held.productId })
        .patch(
          { variants: { update: [{ id: held.id, bundleOnly }] } },
          { headers: { "x-version": product.version } },
        );
      expect(error).toBeNull();
      expect(data?.kind === "SINGLE" && data.variants[0]?.bundleOnly).toBe(
        bundleOnly,
      );
    }
    await expectNoDrift(testDb);
  });
});
