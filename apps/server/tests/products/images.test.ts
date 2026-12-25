import { afterAll, describe, expect, it } from "bun:test";

import { treaty } from "@elysia/eden";
import { productsRouter } from "@rechop/server/modules/products";
import type * as ProductModel from "@rechop/server/modules/products/model";
import { storeRouter } from "@rechop/server/modules/stores";
import { eq } from "drizzle-orm";

import { imageTable, variantImageTable } from "../../drizzle/schema";
import { priced, spiceWorldStoreId, testDb } from "../setup";
import {
  createSessionCookie,
  createTestCategory,
  createTestVariant,
  expectDefined,
  expectNoDrift,
  expectSingle,
  file,
  LOCALE,
  mockRemoteImages,
  mockUtapi,
  named,
  randomLowerString,
  translated,
} from "../utils/helper";

await mockUtapi();
const remote = await mockRemoteImages();
const api = treaty(productsRouter, {
  headers: { cookie: await createSessionCookie(testDb) },
});
const shop = treaty(storeRouter).stores({ storeId: spiceWorldStoreId });
const photo = `${import.meta.dir}/../public/cumin.webp`;
const at = (version: number) => ({ headers: { "x-version": version } });

type Post = Partial<ProductModel.singlePostBody>;

const post = async (body: Post = {}) => {
  const name = `photo ${randomLowerString(10)}`;
  const category = await createTestCategory({
    testDb,
    attributeCount: 1,
    attributeValueCount: 3,
  });
  const values = category.attributes[0]?.values.map(({ id }) => id) ?? [];
  const sent = (body.variants ?? [{}]).map((variant, index) => ({
    prices: priced(500),
    stock: null,
    ...variant,
    attributeValueIds: [values[index] as string],
  }));
  const result = await api.products.post({
    status: "DRAFT",
    translations: translated(name),
    ...body,
    categoryId: category.id,
    variants: sent,
  });
  return { ...result, name, spare: values[2] as string };
};

const showing = (
  images?: ProductModel.singlePostBody["variants"][number]["images"],
) => ({ images }) as ProductModel.singlePostBody["variants"][number];

const gallery = async (status: "DRAFT" | "PUBLISHED" = "DRAFT") => {
  const { data, error, spare } = await post({
    status,
    images: [
      { file: file(photo), position: 0, ref: "a" },
      { file: file(photo), position: 1, ref: "b" },
      { file: file(photo), position: 2, ref: "c" },
    ],
    variants: [
      showing([
        { ref: "b", position: 0 },
        { ref: "c", position: 1 },
      ]),
      showing(),
    ],
  });
  expect(error).toBeNull();
  expectSingle(data);
  const [a, b, c] = data.images;
  const [shown, plain] = data.variants;
  expectDefined(a);
  expectDefined(b);
  expectDefined(c);
  expectDefined(shown);
  expectDefined(plain);
  return { product: data, a, b, c, shown, plain, spare };
};

const read = async (id: string) => {
  const { data } = await api
    .products({ id })
    .get({ query: { locale: LOCALE } });
  expectSingle(data);
  return data;
};

const named404 = async (name: string) =>
  expect(
    await testDb.db.query.product.findFirst({
      where: { translations: { name } },
    }),
  ).toBeUndefined();

describe.concurrent("Images of a product and its variants", () => {
  it("publishes a product without image, then takes away the only one it gets", async () => {
    const { data, error } = await post();
    expect(error).toBeNull();
    expectSingle(data);
    expect(data.images).toEqual([]);

    const { data: published } = await api
      .products({ id: data.id })
      .patch({ status: "PUBLISHED" }, at(data.version));
    expect(published).toMatchObject({ status: "PUBLISHED", images: [] });

    const { data: illustrated } = await api
      .products({ id: data.id })
      .patch(
        { images: { create: [{ file: file(photo), position: 0 }] } },
        at(data.version + 1),
      );
    expect(illustrated?.images).toHaveLength(1);
    const { data: emptied } = await api
      .products({ id: data.id })
      .patch(
        { images: { delete: illustrated?.images.map(({ id }) => id) } },
        at(data.version + 2),
      );
    expect(emptied).toMatchObject({ status: "PUBLISHED", images: [] });

    const listed = await shop.products.get({
      query: { locale: LOCALE, name: data.translations[LOCALE]?.name },
    });
    expect(listed.data).toMatchObject([
      { id: data.id, img: null, imgMedium: null },
    ]);
  });

  it("publishes many drafts without image in one call", async () => {
    const { data } = await post();
    expectSingle(data);
    const { data: bulked, error } = await api.products.bulk.patch({
      products: [{ id: data.id, version: data.version, status: "PUBLISHED" }],
    });
    expect(error).toBeNull();
    expect(bulked?.count).toBe(1);
    expect((await read(data.id)).status).toBe("PUBLISHED");
  });

  it("creates a published product and a published pack without image", async () => {
    const held = await createTestVariant(testDb);
    const [single, pack] = await Promise.all([
      post({ status: "PUBLISHED" }),
      api.products.post({
        kind: "BUNDLE",
        status: "PUBLISHED",
        translations: translated(`pack ${randomLowerString(10)}`),
        variants: [
          {
            prices: priced(900),
            names: named("duo box"),
            slots: [{ quantity: 1, options: [{ variantId: held.id }] }],
          },
        ],
      }),
    ]);
    for (const { data, error } of [single, pack]) {
      expect(error).toBeNull();
      expect(data).toMatchObject({ status: "PUBLISHED", images: [] });
    }
  });

  it("gives each variant its own ordered images", async () => {
    const { product, b, c, shown, plain } = await gallery();
    expect(shown.images).toEqual([
      { imageId: b.id, position: 0 },
      { imageId: c.id, position: 1 },
    ]);
    expect(plain.images).toEqual([]);
    expect(await read(product.id)).toEqual(product);
    expect(
      await testDb.db
        .select({ imageId: variantImageTable.imageId })
        .from(variantImageTable)
        .where(eq(variantImageTable.variantId, shown.id)),
    ).toHaveLength(2);
  });

  it("shows the cover of the variant where a pack picks it", async () => {
    const { product, a, b, shown, plain } = await gallery("PUBLISHED");
    const { data } = await api.products.components.get({
      query: { q: product.translations[LOCALE]?.name as string },
    });
    const covers = new Map(
      data?.variants.map((hit) => [hit.variantId, hit.productImage]),
    );
    expect(covers.get(shown.id)).toBe(b.urlThumb);
    expect(covers.get(plain.id)).toBe(a.urlThumb);
  });

  it("edits the images of a variant and creates one in the same call", async () => {
    const { product, a, b, c, shown, plain } = await gallery();
    const { data, error } = await api.products({ id: product.id }).patch(
      {
        images: { create: [{ file: file(photo), position: 3, ref: "new" }] },
        variants: {
          update: [
            {
              id: shown.id,
              images: {
                create: [{ ref: "new", position: 0 }],
                update: [{ imageId: c.id, position: 1 }],
                delete: [b.id],
              },
            },
            {
              id: plain.id,
              images: { create: [{ imageId: a.id, position: 0 }] },
            },
          ],
        },
      },
      at(product.version),
    );
    expect(error).toBeNull();
    expectSingle(data);
    const [, , , created] = data.images;
    expectDefined(created);
    expect(data.images.map(({ id }) => id)).toEqual([
      a.id,
      b.id,
      c.id,
      created.id,
    ]);
    const imagesOf = (id: string) =>
      data.variants.find((one) => one.id === id)?.images;
    expect(imagesOf(shown.id)).toEqual([
      { imageId: created.id, position: 0 },
      { imageId: c.id, position: 1 },
    ]);
    expect(imagesOf(plain.id)).toEqual([{ imageId: a.id, position: 0 }]);
  });

  it("creates a variant showing new and existing images", async () => {
    const { product, a, spare } = await gallery();
    const { data, error } = await api.products({ id: product.id }).patch(
      {
        images: { create: [{ file: file(photo), position: 3, ref: "new" }] },
        variants: {
          create: [
            {
              prices: priced(700),
              stock: null,
              attributeValueIds: [spare],
              images: [
                { ref: "new", position: 0 },
                { imageId: a.id, position: 1 },
              ],
            },
          ],
        },
      },
      at(product.version),
    );
    expect(error).toBeNull();
    expectSingle(data);
    expect(data.variants.at(-1)?.images).toEqual([
      { imageId: data.images[3]?.id as string, position: 0 },
      { imageId: a.id, position: 1 },
    ]);
  });

  it("does the same for a pack", async () => {
    const held = await createTestVariant(testDb);
    const { data, error } = await api.products.post({
      kind: "BUNDLE",
      status: "PUBLISHED",
      translations: translated(`pack ${randomLowerString(10)}`),
      images: [
        { file: file(photo), position: 0 },
        { file: file(photo), position: 1, ref: "box" },
      ],
      variants: [
        {
          prices: priced(900),
          names: named("duo box"),
          slots: [{ quantity: 1, options: [{ variantId: held.id }] }],
          images: [{ ref: "box", position: 0 }],
        },
      ],
    });
    expect(error).toBeNull();
    expectDefined(data);
    const [cover, box] = data.images;
    const [boxed] = data.variants;
    expectDefined(cover);
    expectDefined(box);
    expectDefined(boxed);
    expect(boxed.images).toEqual([{ imageId: box.id, position: 0 }]);

    const { data: edited, error: failed } = await api
      .products({ id: data.id })
      .patch(
        {
          images: {
            update: [{ id: box.id, position: 0 }],
            delete: [cover.id],
          },
          variants: {
            update: [{ id: boxed.id, images: { delete: [box.id] } }],
          },
        },
        at(data.version),
      );
    expect(failed).toBeNull();
    expect(edited).toMatchObject({
      images: [{ id: box.id, position: 0 }],
      variants: [{ id: boxed.id, images: [] }],
    });
    const { data: emptied } = await api
      .products({ id: data.id })
      .patch({ images: { delete: [box.id] } }, at(data.version + 1));
    expect(emptied).toMatchObject({ status: "PUBLISHED", images: [] });
  });

  it("keeps an image a variant shows until the same call takes it off", async () => {
    const { product, a, b, c, shown } = await gallery();
    const images = {
      delete: [b.id],
      update: [{ id: c.id, position: 1 }],
    };
    const { error } = await api
      .products({ id: product.id })
      .patch({ images }, at(product.version));
    expect(error).toMatchObject({
      status: 409,
      value: { code: "PRODUCT_IMAGE_IN_USE", ids: [shown.id] },
    });
    expect(await read(product.id)).toEqual(product);

    const { data } = await api.products({ id: product.id }).patch(
      {
        images,
        variants: {
          update: [
            {
              id: shown.id,
              images: {
                delete: [b.id],
                update: [{ imageId: c.id, position: 0 }],
              },
            },
          ],
        },
      },
      at(product.version),
    );
    expectSingle(data);
    expect(data.images.map(({ id }) => id)).toEqual([a.id, c.id]);
    expect(data.variants[0]?.images).toEqual([{ imageId: c.id, position: 0 }]);
  });

  it("lets a deleted variant go with the images only it showed", async () => {
    const { product, a, b, c, shown } = await gallery();
    const { data } = await api
      .products({ id: product.id })
      .patch(
        { images: { delete: [b.id, c.id] }, variants: { delete: [shown.id] } },
        at(product.version),
      );
    expectSingle(data);
    expect(data.images.map(({ id }) => id)).toEqual([a.id]);
    expect(data.variants).toHaveLength(1);
  });

  it("names every image reference that does not resolve, and saves nothing", async () => {
    const [{ product, a, b, shown }, other] = await Promise.all([
      gallery(),
      gallery(),
    ]);
    const patch = (images: ProductModel.VariantImageEdits) =>
      api
        .products({ id: product.id })
        .patch(
          { variants: { update: [{ id: shown.id, images }] } },
          at(product.version),
        );
    const [foreign, absent, twice, gap] = await Promise.all([
      patch({ create: [{ imageId: other.a.id, position: 2 }] }),
      patch({ delete: [a.id] }),
      patch({ create: [{ imageId: b.id, position: 2 }] }),
      patch({ delete: [b.id] }),
    ]);
    expect(foreign.error).toMatchObject({
      status: 422,
      value: {
        code: "PATCH_REJECTED",
        details: {
          problems: [{ code: "VARIANT_IMAGE_UNKNOWN", ids: [other.a.id] }],
        },
      },
    });
    expect(absent.error).toMatchObject({
      status: 422,
      value: {
        details: {
          problems: [
            { code: "VARIANT_IMAGE_NOT_FOUND", ids: [shown.id, a.id] },
          ],
        },
      },
    });
    expect(twice.error).toMatchObject({
      status: 409,
      value: { code: "VARIANT_IMAGE_EXISTS", ids: [shown.id, b.id] },
    });
    expect(gap.error).toMatchObject({
      status: 422,
      value: { code: "INVALID_IMAGE_POSITIONS", field: "variants" },
    });
    expect(await read(product.id)).toEqual(product);
  });

  it.each([
    {
      case: "a ref no image declares",
      images: [{ file: file(photo), position: 0, ref: "a" }],
      shows: [{ ref: "b", position: 0 }],
      detail: 'Image ref "b" is used by a variant but not declared in images',
    },
    {
      case: "a ref declared twice",
      images: [
        { file: file(photo), position: 0, ref: "a" },
        { file: file(photo), position: 1, ref: "a" },
      ],
      shows: [{ ref: "a", position: 0 }],
      detail: 'Image ref "a" is declared twice',
    },
    {
      case: "an image shown twice",
      images: [{ file: file(photo), position: 0, ref: "a" }],
      shows: [
        { ref: "a", position: 0 },
        { ref: "a", position: 1 },
      ],
      detail: "Image a is sent twice for one variant: send it once.",
    },
    {
      case: "a gap in the images of a variant",
      images: [{ file: file(photo), position: 0, ref: "a" }],
      shows: [{ ref: "a", position: 1 }],
      detail: "Image positions must be 0 to n-1, each used once",
    },
  ])("refuses to create with $case", async ({ images, shows, detail }) => {
    const { error, name } = await post({
      images: [...images],
      variants: [showing([...shows])],
    });
    expect(error).toMatchObject({
      status: 422,
      value: { type: "validation", detail },
    });
    await named404(name);
  });

  it("changes nothing when the images of a variant stay where they are", async () => {
    const { product, b, shown } = await gallery();
    const { data } = await api.products({ id: product.id }).patch(
      {
        variants: {
          update: [
            {
              id: shown.id,
              images: { update: [{ imageId: b.id, position: 0 }] },
            },
          ],
        },
      },
      at(product.version),
    );
    expect(data).toEqual(product);
  });

  it("downloads images by address, and replaces one keeping its id and its variants", async () => {
    const [first, second] = [remote.serveFile(photo), remote.serveFile(photo)];
    const { data, error } = await post({
      images: [
        { url: first, position: 0, ref: "a" },
        { file: file(photo), position: 1 },
      ],
      variants: [showing([{ ref: "a", position: 0 }])],
    });
    expect(error).toBeNull();
    expectSingle(data);
    const [image] = data.images;
    expectDefined(image);

    const { data: replaced } = await api
      .products({ id: data.id })
      .patch(
        { images: { update: [{ id: image.id, url: second }] } },
        at(data.version),
      );
    expectSingle(replaced);
    expect(replaced.images[0]).toMatchObject({ id: image.id, position: 0 });
    expect(replaced.images[0]?.keyLarge).not.toBe(image.keyLarge);
    expect(replaced.variants[0]?.images).toEqual([
      { imageId: image.id, position: 0 },
    ]);

    const { error: both } = await api.products({ id: data.id }).patch(
      {
        images: {
          update: [{ id: image.id, url: second, file: file(photo) }],
        },
      },
      at(data.version + 1),
    );
    expect(both).toMatchObject({
      status: 422,
      value: { detail: "Send the image as file or url, not both" },
    });
  });

  it("creates nothing when one address fails, and lists all of them", async () => {
    const good = remote.serveFile(photo);
    const missing = "https://gone.example.com/a.jpg";
    const page = remote.serve(() => new Response("<html></html>"));
    const { error, name } = await post({
      images: [good, missing, page].map((url, position) => ({ url, position })),
    });
    expect(error).toMatchObject({
      status: 422,
      value: { code: "IMAGE_URL_UNREACHABLE", field: "images" },
    });
    const refused = error?.value as { details?: { urls?: string[] } } | null;
    expect(refused?.details?.urls?.toSorted()).toEqual(
      [missing, page].toSorted(),
    );
    await named404(name);
  });

  it("deletes the links with the product", async () => {
    const { product, shown } = await gallery();
    const { error } = await api.products({ id: product.id }).delete();
    expect(error).toBeNull();
    const [links, images] = await Promise.all([
      testDb.db
        .select()
        .from(variantImageTable)
        .where(eq(variantImageTable.variantId, shown.id)),
      testDb.db
        .select()
        .from(imageTable)
        .where(eq(imageTable.productId, product.id)),
    ]);
    expect([...links, ...images]).toEqual([]);
  });
});

afterAll(() => expectNoDrift(testDb));
