import { describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { localeRouter } from "@rechop/server/modules/locales";
import { storeRouter } from "@rechop/server/modules/stores";
import { MAX_GALLERY_PHOTOS } from "@rechop/server/modules/stores/constants";
import { eq, inArray } from "drizzle-orm";

import { imageDeletionTable, imageTable, storeTable } from "../drizzle/schema";
import { testDb } from "./setup";
import {
  createMember,
  createShop,
  expectDefined,
  file,
  LOCALE,
  mockRemoteImages,
  mockUtapi,
  race,
} from "./utils/helper";
import { serveLocales, setPlan } from "./utils/stores";

const ENGLISH = "en" as const;

const { failNextUpload, uploadFiles } = await mockUtapi();
const remote = await mockRemoteImages();
const photo = `${import.meta.dir}/public/cumin.webp`;
const at = (version: number) => ({ headers: { "x-version": version } });
const anyone = treaty(storeRouter);

const merchant = async () => {
  const { cookie, organizationId } = await createMember(testDb);
  await setPlan(testDb, organizationId, "MAX");
  const headers = { headers: { cookie } };
  const { locales } = treaty(localeRouter, headers);
  const added = await locales.post({ code: ENGLISH });
  expect(added.error).toBeNull();
  return {
    cookie,
    organizationId,
    locales,
    stores: treaty(storeRouter, headers).stores,
    shop: await createShop(cookie),
  };
};

const hung = async (count = 3) => {
  const owner = await merchant();
  const { data, error } = await owner.stores({ storeId: owner.shop.id }).patch(
    {
      gallery: {
        create: Array.from({ length: count }, (_, position) => ({
          file: file(photo),
          position,
          translations: [{ locale: LOCALE, caption: `Photo ${position}` }],
        })),
      },
    },
    at(owner.shop.version),
  );
  expect(error).toBeNull();
  expectDefined(data);
  return {
    ...owner,
    store: data,
    ids: data.gallery.map(({ id }) => id),
    route: owner.stores({ storeId: data.id }),
  };
};

const rowsOf = async (storeId: string) =>
  await testDb.db
    .select()
    .from(imageTable)
    .where(eq(imageTable.storeId, storeId))
    .orderBy(imageTable.position);

const keysOf = (rows: Awaited<ReturnType<typeof rowsOf>>) =>
  rows.flatMap((row) => [row.keyThumb, row.keyMedium, row.keyLarge]);

const queued = async (keys: string[]) =>
  (
    await testDb.db
      .select({ key: imageDeletionTable.fileKey })
      .from(imageDeletionTable)
      .where(inArray(imageDeletionTable.fileKey, keys))
  ).map(({ key }) => key);

describe.concurrent("Gallery of a store", () => {
  test("hangs files and addresses in order, and shows them in each language", async () => {
    const { shop, stores, locales, organizationId } = await merchant();
    expect(shop.gallery).toEqual([]);
    const live = await locales({ code: ENGLISH }).patch({ enabled: true });
    expect(live.error).toBeNull();
    await serveLocales(testDb, shop.id, [ENGLISH]);

    const { data, error } = await stores({ storeId: shop.id }).patch(
      {
        gallery: {
          create: [
            { file: file(photo), position: 1 },
            {
              url: remote.serveFile(photo),
              position: 0,
              translations: [
                { locale: LOCALE, caption: "La salle, le soir" },
                { locale: ENGLISH, caption: "The dining room at night" },
              ],
            },
            {
              file: file(photo),
              position: 2,
              translations: [{ locale: LOCALE, caption: "La terrasse" }],
            },
          ],
        },
      },
      at(shop.version),
    );
    expect(error).toBeNull();
    expectDefined(data);
    expect(data.version).toBe(shop.version + 1);
    expect(
      data.gallery.map(({ position, caption }) => [position, caption]),
    ).toEqual([
      [0, { fr: "La salle, le soir", en: "The dining room at night" }],
      [1, {}],
      [2, { fr: "La terrasse" }],
    ]);
    const read = await stores({ storeId: shop.id }).get();
    expect(read.data).toEqual(data);

    const rows = await rowsOf(shop.id);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({ organizationId, productId: null });
    expect(await queued(keysOf(rows))).toEqual([]);

    const { gallery } = anyone.stores({ storeId: shop.id });
    const [french, english] = await Promise.all([
      gallery.get({ query: { locale: LOCALE } }),
      gallery.get({ query: { locale: ENGLISH } }),
    ]);
    expect(french.data).toEqual(
      data.gallery.map(({ id, caption }, index) => ({
        id,
        caption: caption.fr ?? null,
        urlThumb: rows[index]?.urlThumb as string,
        urlMedium: rows[index]?.urlMedium as string,
        urlLarge: rows[index]?.urlLarge as string,
      })),
    );
    expect(english.data?.map(({ caption }) => caption)).toEqual([
      "The dining room at night",
      null,
      null,
    ]);
    const { data: listed } = await stores.get();
    expect(listed?.[0]).not.toHaveProperty("gallery");
  });

  test("moves, replaces, renames and removes photos in one call, and frees only the files gone", async () => {
    const { store, ids, route } = await hung();
    const [first, second, third] = ids;
    expectDefined(first);
    expectDefined(second);
    expectDefined(third);
    const before = await rowsOf(store.id);
    const { data, error } = await route.patch(
      {
        gallery: {
          create: [{ file: file(photo), position: 1 }],
          update: [
            {
              id: third,
              position: 0,
              file: file(photo),
              translations: {
                create: [{ locale: ENGLISH, caption: "Third" }],
                delete: [LOCALE],
              },
            },
            {
              id: second,
              position: 2,
              translations: {
                update: [{ locale: LOCALE, caption: "Deuxième" }],
              },
            },
          ],
          delete: [first],
        },
      },
      at(store.version),
    );
    expect(error).toBeNull();
    expect(data?.version).toBe(store.version + 1);
    expect(
      data?.gallery.map(({ id, caption }) => [ids.indexOf(id), caption]),
    ).toEqual([
      [2, { en: "Third" }],
      [-1, {}],
      [1, { fr: "Deuxième" }],
    ]);
    const gone = keysOf(before.filter(({ id }) => id !== second));
    const kept = keysOf(before.filter(({ id }) => id === second));
    expect((await queued(gone)).toSorted()).toEqual(gone.toSorted());
    expect(await queued([...kept, ...keysOf(await rowsOf(store.id))])).toEqual(
      [],
    );
  });

  test("a gallery sent as it is keeps the version of the store", async () => {
    const { store, ids, route } = await hung(1);
    const [id] = ids;
    expectDefined(id);
    const [empty, same] = await Promise.all([
      route.patch({ gallery: {} }, at(store.version)),
      route.patch(
        {
          gallery: {
            update: [
              {
                id,
                position: 0,
                translations: {
                  update: [{ locale: LOCALE, caption: "Photo 0" }],
                },
              },
            ],
          },
        },
        at(store.version),
      ),
    ]);
    expect(empty.data).toEqual(store);
    expect(same.data).toEqual(store);
  });

  test("refuses the photo of another store or merchant, and lists every problem at once", async () => {
    const [mine, theirs] = await Promise.all([hung(1), hung(1)]);
    const sibling = await createShop(mine.cookie);
    const [own] = mine.ids;
    const [foreign] = theirs.ids;
    expectDefined(own);
    expectDefined(foreign);
    const outcomes = await Promise.all([
      mine.route.patch(
        { gallery: { delete: [foreign] } },
        at(mine.store.version),
      ),
      mine.route.patch(
        { gallery: { update: [{ id: foreign, file: file(photo) }] } },
        at(mine.store.version),
      ),
      mine
        .stores({ storeId: sibling.id })
        .patch({ gallery: { delete: [own] } }, at(sibling.version)),
    ]);
    for (const [index, { error }] of outcomes.entries()) {
      expect(error).toMatchObject({
        status: 422,
        value: {
          code: "PATCH_REJECTED",
          details: {
            problems: [
              {
                field: "gallery",
                code: "PHOTO_NOT_FOUND",
                ids: [index === 2 ? own : foreign],
              },
            ],
          },
        },
      });
    }
    const { error: several } = await mine.route.patch(
      {
        defaultLocale: ENGLISH,
        gallery: {
          create: [
            {
              file: file(photo),
              position: 5,
              translations: [{ locale: "de", caption: "Der Saal" }],
            },
          ],
          update: [
            {
              id: own,
              translations: {
                create: [{ locale: LOCALE, caption: "Encore" }],
                update: [{ locale: ENGLISH, caption: "Again" }],
              },
            },
          ],
        },
      },
      at(mine.store.version),
    );
    expect(several).toMatchObject({
      status: 422,
      value: {
        code: "PATCH_REJECTED",
        details: {
          problems: [
            { code: "INVALID_PHOTO_POSITIONS", field: "gallery" },
            { code: "TRANSLATION_LOCALE_NOT_FOUND", locales: ["de"] },
            { code: "TRANSLATION_NOT_FOUND", locales: [ENGLISH], ids: [own] },
            { code: "DEFAULT_LOCALE_NOT_SERVED" },
          ],
        },
      },
    });
    const { data } = await theirs.route.get();
    expect(data).toEqual(theirs.store);
    const { data: untouched } = await mine.route.get();
    expect(untouched).toEqual(mine.store);
  });

  test("refuses a photo past the limit, a repeated language and a blank caption", async () => {
    const { shop, stores, organizationId } = await merchant();
    await testDb.db.insert(imageTable).values(
      Array.from({ length: MAX_GALLERY_PHOTOS }, (_, position) => {
        const key = crypto.randomUUID();
        const url = `https://images.test/${key}.webp`;
        return {
          id: Bun.randomUUIDv7(),
          organizationId,
          storeId: shop.id,
          position,
          keyThumb: `thumb-${key}`,
          keyMedium: `medium-${key}`,
          keyLarge: `large-${key}`,
          urlThumb: url,
          urlMedium: url,
          urlLarge: url,
        };
      }),
    );
    const route = stores({ storeId: shop.id });
    const { error: full } = await route.patch(
      { gallery: { create: [{ file: file(photo), position: 0 }] } },
      at(shop.version),
    );
    expect(full).toMatchObject({
      status: 422,
      value: { details: { problems: [{ code: "GALLERY_FULL" }] } },
    });
    const twice = { locale: LOCALE, caption: "La salle" };
    const invalid = await Promise.all(
      [[twice, twice], [{ locale: LOCALE, caption: "  " }]].map(
        async (translations) =>
          await route.patch(
            {
              gallery: {
                create: [{ file: file(photo), position: 0, translations }],
              },
            },
            at(shop.version),
          ),
      ),
    );
    expect(invalid.map(({ status }) => status)).toEqual([422, 422]);
    expect(await rowsOf(shop.id)).toHaveLength(MAX_GALLERY_PHOTOS);
  });

  test("a stale version and a store of another merchant write nothing", async () => {
    const [mine, theirs] = await Promise.all([hung(1), merchant()]);
    const gallery = { create: [{ file: file(photo), position: 1 }] };
    const [stale, foreign] = await Promise.all([
      mine.route.patch({ gallery }, at(mine.store.version - 1)),
      theirs
        .stores({ storeId: mine.store.id })
        .patch({ gallery }, at(mine.store.version)),
    ]);
    expect(stale.error).toMatchObject({
      status: 409,
      value: { code: "VERSION_CONFLICT", version: mine.store.version },
    });
    expect(foreign.error).toMatchObject({
      status: 404,
      value: { code: "STORE_NOT_FOUND" },
    });
    expect(await rowsOf(mine.store.id)).toHaveLength(1);
  });

  test("removing a language takes its captions, and a missing one never keeps it offline", async () => {
    const { store, ids, route, locales } = await hung(1);
    const [id] = ids;
    expectDefined(id);
    const live = await locales({ code: ENGLISH }).patch({ enabled: true });
    expect(live.error).toBeNull();
    const captioned = await route.patch(
      {
        gallery: {
          update: [
            {
              id,
              translations: {
                create: [{ locale: ENGLISH, caption: "The dining room" }],
              },
            },
          ],
        },
      },
      at(store.version),
    );
    expect(captioned.data?.gallery[0]?.caption).toEqual({
      en: "The dining room",
      fr: "Photo 0",
    });
    const offline = await locales({ code: ENGLISH }).patch({ enabled: false });
    expect(offline.error).toBeNull();
    const removed = await locales({ code: ENGLISH }).delete();
    expect(removed.error).toBeNull();
    const { data } = await route.get();
    expect(data?.gallery[0]?.caption).toEqual({ fr: "Photo 0" });
  });

  test("the database refuses a photo owned by a product and a store", async () => {
    const { store } = await hung(1);
    const { foreignProduct } = await import("./utils/foreign");
    const { product } = await foreignProduct();
    await expect(
      (async () =>
        await testDb.db
          .update(imageTable)
          .set({ productId: product.id })
          .where(eq(imageTable.storeId, store.id)))(),
    ).rejects.toMatchObject({
      cause: { constraint: "Image_owner_check" },
    });
  });
});

test.serial(
  "two saves at once keep one gallery and leave no file behind",
  async () => {
    const { store, route } = await hung(1);
    const { uploadedFiles } = await mockUtapi();
    const add = async () =>
      await route.patch(
        { gallery: { create: [{ file: file(photo), position: 1 }] } },
        at(store.version),
      );
    const outcomes = await race(testDb, storeTable, store.id, add, add);
    expect(outcomes.map(({ status }) => status).toSorted()).toEqual([200, 409]);
    const rows = await rowsOf(store.id);
    expect(rows).toHaveLength(2);
    const kept = new Set(keysOf(rows));
    const uploaded = uploadedFiles.flatMap(({ customId }) => customId ?? []);
    expect(uploaded).toHaveLength(6);
    const orphans = uploaded.filter((key) => !kept.has(key));
    expect(orphans).toHaveLength(3);
    expect((await queued(uploaded)).toSorted()).toEqual(orphans.toSorted());
  },
);

const duringUpload = async <T>(
  call: () => PromiseLike<T>,
  meanwhile: () => Promise<unknown>,
) => {
  const upload = uploadFiles.getMockImplementation();
  expectDefined(upload);
  const keys: string[] = [];
  uploadFiles.mockImplementationOnce((async (
    files: (File & { customId: string })[],
  ) => {
    keys.push(...files.map(({ customId }) => customId));
    await meanwhile();
    return await (upload as unknown as (sent: File[]) => Promise<unknown>)(
      files,
    );
  }) as unknown as typeof upload);
  const outcome = await call();
  expect(keys).toHaveLength(3);
  expect((await queued(keys)).toSorted()).toEqual(keys.toSorted());
  return outcome;
};

test.serial(
  "a store edited during the upload keeps that edit and none of the photos",
  async () => {
    const { store, route } = await hung(1);
    const { error } = await duringUpload(
      () =>
        route.patch(
          { gallery: { create: [{ file: file(photo), position: 1 }] } },
          at(store.version),
        ),
      async () => await route.patch({ name: "Renamed" }, at(store.version)),
    );
    expect(error).toMatchObject({
      status: 409,
      value: { code: "VERSION_CONFLICT", version: store.version + 1 },
    });
    const { data } = await route.get();
    expect(data).toMatchObject({ name: "Renamed", gallery: store.gallery });
  },
);

test.serial(
  "a language removed during the upload refuses its caption, and saves nothing",
  async () => {
    const { store, route, locales } = await hung(1);
    const { error } = await duringUpload(
      () =>
        route.patch(
          {
            gallery: {
              create: [
                {
                  file: file(photo),
                  position: 1,
                  translations: [{ locale: ENGLISH, caption: "The terrace" }],
                },
              ],
            },
          },
          at(store.version),
        ),
      async () => await locales({ code: ENGLISH }).delete(),
    );
    expect(error).toMatchObject({
      status: 422,
      value: {
        details: {
          problems: [
            { code: "TRANSLATION_LOCALE_NOT_FOUND", locales: [ENGLISH] },
          ],
        },
      },
    });
    const { data } = await route.get();
    expect(data).toEqual(store);
  },
);

test.serial("a photo that fails to upload saves nothing", async () => {
  const { store, route } = await hung(1);
  const keys = failNextUpload(4);
  const { error } = await route.patch(
    {
      gallery: {
        create: [1, 2].map((position) => ({ file: file(photo), position })),
      },
    },
    at(store.version),
  );
  expect(error).toMatchObject({ status: 503 });
  expect((await queued(keys)).toSorted()).toEqual(keys.toSorted());
  const { data } = await route.get();
  expect(data).toEqual(store);
});
