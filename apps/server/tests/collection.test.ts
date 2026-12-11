import { afterAll, describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { collectionRouter } from "@spice-world/server/modules/collections";
import { localeRouter } from "@spice-world/server/modules/locales";
import type { languageCode } from "@spice-world/server/modules/locales/model";
import { productsRouter } from "@spice-world/server/modules/products";
import { eq, inArray } from "drizzle-orm";

import { collectionTable, localeTable, productTable } from "../drizzle/schema";
import { testDb } from "./setup";
import {
  createSessionCookie,
  createTestProducts,
  expectDefined,
  expectNoDrift,
  LOCALE,
  mockUtapi,
  named,
  randomLowerString,
  translated,
} from "./utils/helper";

await mockUtapi();
const headers = { cookie: await createSessionCookie(testDb) };
const api = treaty(collectionRouter, { headers });
const productsApi = treaty(productsRouter, { headers });
const { locales } = treaty(localeRouter, { headers });

describe.concurrent("Collection routes test", () => {
  const missingId = "00000000-0000-4000-8000-000000000000";
  const handle = () => `test-${randomLowerString(10)}`;
  const fields = (h: string, name: string) => ({
    handle: h,
    translations: named(name),
  });
  const edit = (h: string, name: string) => ({
    handle: h,
    translations: { update: named(name) },
  });
  const shown = (h: string, name: string) => ({
    handle: h,
    name: { [LOCALE]: name },
  });
  const query = { query: { locale: LOCALE } };

  test.each([
    ["anonymous", 401],
    ["user", 403],
  ] as const)("requests are refused to %s", async (role, expected) => {
    const { data } = await api.collections.post({
      ...fields(handle(), "Auth"),
    });
    expectDefined(data);
    const client = treaty(collectionRouter, {
      headers:
        role === "user"
          ? { cookie: await createSessionCookie(testDb, "customer") }
          : {},
    });
    const collection = client.collections({ id: data.id });
    const results = await Promise.all([
      client.collections.post(fields(handle(), "Nope")),
      collection.patch(edit(handle(), "Nope"), {
        headers: { "x-version": 1 },
      }),
      collection.delete(),
      client.collections.get(),
      collection.get(),
    ]);
    expect(results.map(({ status }) => status)).toEqual(
      new Array(5).fill(expected),
    );
    const after = await api.collections({ id: data.id }).get();
    expect(after.data).toEqual(data);
  });

  describe("collection POST", () => {
    test("returns the ordered collection, the same object as getById", async () => {
      const [a, b, c] = await createTestProducts(testDb, 3);
      expectDefined(a);
      expectDefined(b);
      expectDefined(c);
      const h = handle();
      const { data, status } = await api.collections.post({
        ...fields(h, "Featured"),
        productIds: [c.id, a.id, b.id],
      });
      expect(status).toBe(201);
      expectDefined(data);
      expect(data).toEqual({
        id: data.id,
        ...shown(h, "Featured"),
        productIds: [c.id, a.id, b.id],
        version: 1,
        createdAt: expect.any(Date),
        updatedAt: expect.any(Date),
      });
      const byId = await api.collections({ id: data.id }).get();
      expect(byId.data).toEqual(data);
    });

    test("rejects a NUL character", async () => {
      const { error } = await api.collections.post({
        ...fields(handle(), "a\u0000b"),
      });
      expect(error).toMatchObject({
        status: 400,
        value: { code: "INVALID_TEXT" },
      });
    });

    test("without products creates an empty collection", async () => {
      const { data, status } = await api.collections.post({
        ...fields(handle(), "Empty"),
      });
      expect(status).toBe(201);
      expect(data?.productIds).toEqual([]);
    });

    test("with an unknown product creates nothing", async () => {
      const h = handle();
      const { error, status } = await api.collections.post({
        ...fields(h, "Atomic"),
        productIds: [missingId],
      });
      expect(status).toBe(422);
      expect(error?.value).toMatchObject({
        code: "COLLECTION_PRODUCT_NOT_FOUND",
        field: "productIds",
        ids: [missingId],
        detail: `There is no product ${missingId}. Use product ids from list_products.`,
      });
      const rows = await testDb.db
        .select()
        .from(collectionTable)
        .where(eq(collectionTable.handle, h));
      expect(rows).toHaveLength(0);
    });

    test("rejects a duplicate handle", async () => {
      const h = handle();
      await api.collections.post(fields(h, "First"));
      const { error, status } = await api.collections.post({
        ...fields(h, "Second"),
      });
      expect(status).toBe(409);
      expect(error?.value).toMatchObject({
        code: "COLLECTION_HANDLE_ALREADY_EXISTS",
      });
    });

    test.each(["Featured", "with space", "-leading", "double--dash"])(
      "rejects the invalid handle %p",
      async (invalid) => {
        const { status } = await api.collections.post({
          ...fields(invalid, "Invalid"),
        });
        expect(status).toBe(422);
      },
    );

    test("rejects duplicate product ids", async () => {
      const [a] = await createTestProducts(testDb, 1);
      expectDefined(a);
      const duplicate = await api.collections.post({
        ...fields(handle(), "Duplicate"),
        productIds: [a.id, a.id],
      });
      expect(duplicate.status).toBe(422);
    });
  });

  describe("collection translations", () => {
    const disabledLocale = async (code: languageCode) => {
      await testDb.db
        .insert(localeTable)
        .values({ code, searchConfig: "simple" })
        .onConflictDoNothing();
      return code;
    };

    test("rejects a language not added to the shop", async () => {
      const { error, status } = await api.collections.post({
        handle: handle(),
        translations: [
          { locale: LOCALE, name: "Known" },
          { locale: "nl", name: "Unknown" },
        ],
      });
      expect(status).toBe(422);
      expect(error?.value).toMatchObject({
        code: "TRANSLATION_LOCALE_NOT_FOUND",
        field: "translations",
        locales: ["nl"],
      });
    });

    test("rejects a collection missing an enabled language", async () => {
      const code = await disabledLocale("ca");
      const { error, status } = await api.collections.post({
        handle: handle(),
        translations: [{ locale: code, name: "Only draft" }],
      });
      expect(status).toBe(422);
      expect(error?.value).toMatchObject({ code: "TRANSLATION_MISSING" });
    });

    test("loses a translation with its language", async () => {
      const code = await disabledLocale("da");
      const { data: created } = await api.collections.post({
        handle: handle(),
        translations: [
          { locale: LOCALE, name: "Kept" },
          { locale: code, name: "Dropped" },
        ],
      });
      expectDefined(created);
      expect(created.name).toEqual({ [LOCALE]: "Kept", [code]: "Dropped" });

      const { status } = await locales({ code }).delete();
      expect(status).toBe(200);
      const { data } = await api.collections({ id: created.id }).get();
      expect(data?.name).toEqual({ [LOCALE]: "Kept" });
    });

    test("keeps one handle for every language", async () => {
      const code = await disabledLocale("el");
      const created = await api.collections.post({
        handle: handle(),
        translations: [
          { locale: LOCALE, name: "First" },
          { locale: code, name: "Premier" },
        ],
      });
      expectDefined(created.data);
      const moved = handle();
      const { data, status } = await api
        .collections({ id: created.data.id })
        .patch(
          { handle: moved },
          { headers: { "x-version": created.data.version } },
        );
      expect(status).toBe(200);
      expect(data).toMatchObject({
        handle: moved,
        name: { [LOCALE]: "First", [code]: "Premier" },
        version: created.data.version + 1,
      });
    });

    test("renames one language and keeps the others", async () => {
      const code = await disabledLocale("eu");
      const h = handle();
      const created = await api.collections.post({
        handle: h,
        translations: [
          { locale: LOCALE, name: "Before" },
          { locale: code, name: "Avant" },
        ],
      });
      expectDefined(created.data);
      const { data, status } = await api
        .collections({ id: created.data.id })
        .patch(
          { translations: { update: [{ locale: LOCALE, name: "After" }] } },
          { headers: { "x-version": created.data.version } },
        );
      expect(status).toBe(200);
      expect(data).toMatchObject({
        handle: h,
        name: { [LOCALE]: "After", [code]: "Avant" },
        version: created.data.version + 1,
      });
    });

    test("removes a disabled language but never an enabled one", async () => {
      const code = await disabledLocale("fi");
      const created = await api.collections.post({
        handle: handle(),
        translations: [
          { locale: LOCALE, name: "Both" },
          { locale: code, name: "Les deux" },
        ],
      });
      expectDefined(created.data);
      const collection = api.collections({ id: created.data.id });
      const required = await collection.patch(
        { translations: { delete: [LOCALE] } },
        { headers: { "x-version": created.data.version } },
      );
      expect(required.status).toBe(409);
      expect(required.error?.value).toMatchObject({
        code: "TRANSLATION_REQUIRED",
      });
      const { data, status } = await collection.patch(
        { translations: { delete: [code] } },
        { headers: { "x-version": created.data.version } },
      );
      expect(status).toBe(200);
      expect(data).toMatchObject({
        name: { [LOCALE]: "Both" },
        version: created.data.version + 1,
      });
      expect(Object.keys(data?.name ?? {})).toEqual([LOCALE]);
    });

    test("rejects creating a language the collection already has", async () => {
      const created = await api.collections.post(fields(handle(), "Twice"));
      expectDefined(created.data);
      const { error } = await api
        .collections({ id: created.data.id })
        .patch(
          { translations: { create: named("Again") } },
          { headers: { "x-version": created.data.version } },
        );
      expect(error).toMatchObject({
        status: 409,
        value: {
          code: "TRANSLATION_ALREADY_EXISTS",
          detail:
            'This collection already has a "fr" translation. Send it under update to change it.',
        },
      });
      expect(
        (await api.collections({ id: created.data.id }).get()).data,
      ).toEqual(created.data);
    });

    test.each(["update", "delete"] as const)(
      "rejects %s on a language the collection does not have",
      async (operation) => {
        const code = await disabledLocale("ga");
        const created = await api.collections.post(fields(handle(), "Single"));
        expectDefined(created.data);
        const { error } = await api.collections({ id: created.data.id }).patch(
          {
            translations:
              operation === "update"
                ? { update: [{ locale: code, name: "Aon" }] }
                : { delete: [code] },
          },
          { headers: { "x-version": created.data.version } },
        );
        expect(error).toMatchObject({
          status: 422,
          value: {
            code: "PATCH_REJECTED",
            details: {
              problems: [
                {
                  field: "translations",
                  code: "TRANSLATION_NOT_FOUND",
                  locales: ["ga"],
                  detail:
                    'This collection has no "ga" translation to update or delete. Send it under create to add it.',
                },
              ],
            },
          },
        });
      },
    );

    test("adds a disabled language with create", async () => {
      const code = await disabledLocale("hu");
      const created = await api.collections.post(fields(handle(), "Added"));
      expectDefined(created.data);
      const { data, status } = await api
        .collections({ id: created.data.id })
        .patch(
          { translations: { create: [{ locale: code, name: "Hozzáadva" }] } },
          { headers: { "x-version": created.data.version } },
        );
      expect(status).toBe(200);
      expect(data?.name).toEqual({ [LOCALE]: "Added", [code]: "Hozzáadva" });
    });
  });

  describe("collection GET", () => {
    test("returns 404 for an unknown collection", async () => {
      const { status, error } = await api.collections({ id: missingId }).get();
      expect(status).toBe(404);
      expect(error?.value).toMatchObject({ code: "COLLECTION_NOT_FOUND" });
    });

    test("deleting a product removes it from its collections", async () => {
      const [a, b] = await createTestProducts(testDb, 2);
      expectDefined(a);
      expectDefined(b);
      const created = await api.collections.post({
        ...fields(handle(), "Cascade"),
        productIds: [a.id, b.id],
      });
      expectDefined(created.data);
      await testDb.db.delete(productTable).where(eq(productTable.id, a.id));
      const { data } = await api.collections({ id: created.data.id }).get();
      expect(data?.productIds).toEqual([b.id]);
    });

    test("lists collections with their ordered products", async () => {
      const [a] = await createTestProducts(testDb, 1);
      expectDefined(a);
      const created = await api.collections.post({
        ...fields(handle(), "Listed"),
        productIds: [a.id],
      });
      expectDefined(created.data);
      const { data, status } = await api.collections.get();
      expect(status).toBe(200);
      expect(data).toContainEqual(created.data);
    });
  });

  describe("collection PATCH", () => {
    test("replaces the selection and its order, the same object as getById", async () => {
      const [a, b, c] = await createTestProducts(testDb, 3);
      expectDefined(a);
      expectDefined(b);
      expectDefined(c);
      const created = await api.collections.post({
        ...fields(handle(), "Home"),
        productIds: [a.id, b.id],
      });
      expectDefined(created.data);
      const newHandle = handle();
      const { data, status } = await api
        .collections({ id: created.data.id })
        .patch(
          { ...edit(newHandle, "Home"), productIds: [c.id, a.id] },
          { headers: { "x-version": created.data.version } },
        );
      expect(status).toBe(200);
      expect(data).toEqual({
        id: created.data.id,
        ...shown(newHandle, "Home"),
        productIds: [c.id, a.id],
        version: 2,
        createdAt: created.data.createdAt,
        updatedAt: expect.any(Date),
      });
      expectDefined(data);
      expect(data.updatedAt.getTime()).toBeGreaterThan(
        created.data.updatedAt.getTime(),
      );
      const byId = await api.collections({ id: created.data.id }).get();
      expect(byId.data).toEqual(data);
    });

    test("adds products at the end and removes others, keeping the order", async () => {
      const [a, b, c, d] = await createTestProducts(testDb, 4);
      expectDefined(a);
      expectDefined(b);
      expectDefined(c);
      expectDefined(d);
      const created = await api.collections.post({
        ...fields(handle(), "Members"),
        productIds: [a.id, b.id, c.id],
      });
      expectDefined(created.data);
      const collection = api.collections({ id: created.data.id });
      const { data, status } = await collection.patch(
        { products: { add: [d.id, a.id], remove: [b.id] } },
        { headers: { "x-version": created.data.version } },
      );
      expect(status).toBe(200);
      expect(data).toMatchObject({
        productIds: [a.id, c.id, d.id],
        version: 2,
      });
      expect((await collection.get()).data).toEqual(data);
    });

    test("adding a member or removing a stranger writes nothing", async () => {
      const [a, b] = await createTestProducts(testDb, 2);
      expectDefined(a);
      expectDefined(b);
      const created = await api.collections.post({
        ...fields(handle(), "Idempotent"),
        productIds: [a.id],
      });
      expectDefined(created.data);
      const { data } = await api
        .collections({ id: created.data.id })
        .patch(
          { products: { add: [a.id], remove: [b.id] } },
          { headers: { "x-version": created.data.version } },
        );
      expect(data).toEqual(created.data);
    });

    test("with an unknown product to add or remove writes nothing", async () => {
      const [a] = await createTestProducts(testDb, 1);
      expectDefined(a);
      const created = await api.collections.post(fields(handle(), "Unknown"));
      expectDefined(created.data);
      const collection = api.collections({ id: created.data.id });
      const { error } = await collection.patch(
        { products: { add: [a.id], remove: [missingId] } },
        { headers: { "x-version": created.data.version } },
      );
      expect(error).toMatchObject({
        status: 422,
        value: {
          code: "PATCH_REJECTED",
          details: {
            problems: [
              {
                field: "products",
                code: "COLLECTION_PRODUCT_NOT_FOUND",
                ids: [missingId],
              },
            ],
          },
        },
      });
      expect((await collection.get()).data).toEqual(created.data);
    });

    test("refuses to add a product to a collection that already holds 100", async () => {
      const products = await createTestProducts(testDb, 101);
      const [joining, ...members] = products;
      expectDefined(joining);
      const created = await api.collections.post({
        ...fields(handle(), "Full"),
        productIds: members.map(({ id }) => id),
      });
      expectDefined(created.data);
      const collection = api.collections({ id: created.data.id });
      const { error } = await collection.patch(
        { products: { add: [joining.id] } },
        { headers: { "x-version": created.data.version } },
      );
      expect(error).toMatchObject({
        status: 409,
        value: { code: "COLLECTION_FULL" },
      });
      expect((await collection.get()).data).toEqual(created.data);
    });

    test.each([
      [
        "a product sent twice across add and remove",
        { products: { add: [missingId], remove: [missingId] } },
        `Product ${missingId} is sent more than once across add and remove: send it once.`,
      ],
      [
        "products together with productIds",
        { products: { add: [missingId] }, productIds: [missingId] },
        "Send products to add and remove some, or productIds to set the whole ordered list, not both.",
      ],
    ])("rejects %s", async (_, body, detail) => {
      const { error } = await api
        .collections({ id: missingId })
        .patch(body, { headers: { "x-version": 1 } });
      expect(error).toMatchObject({ status: 422, value: { detail } });
    });

    test("with only a translation keeps the products", async () => {
      const [a] = await createTestProducts(testDb, 1);
      expectDefined(a);
      const h = handle();
      const created = await api.collections.post({
        ...fields(h, "Before"),
        productIds: [a.id],
      });
      expectDefined(created.data);
      const { data } = await api
        .collections({ id: created.data.id })
        .patch(edit(h, "After"), {
          headers: { "x-version": created.data.version },
        });
      expect(data).toMatchObject({
        ...shown(h, "After"),
        productIds: [a.id],
        version: 2,
      });
    });

    test("only one of two concurrent patches on the same version succeeds", async () => {
      const [a, b] = await createTestProducts(testDb, 2);
      expectDefined(a);
      expectDefined(b);
      const created = await api.collections.post({
        ...fields(handle(), "Concurrent"),
      });
      expectDefined(created.data);
      const collection = api.collections({ id: created.data.id });
      const { version } = created.data;

      const results = await Promise.all([
        collection.patch(
          { ...edit(handle(), "A"), productIds: [a.id] },
          { headers: { "x-version": version } },
        ),
        collection.patch(
          { ...edit(handle(), "B"), productIds: [b.id] },
          { headers: { "x-version": version } },
        ),
      ]);
      expect(results.map(({ status }) => status).sort()).toEqual([200, 409]);
      expect(results.find(({ status }) => status === 409)?.error).toMatchObject(
        { value: { code: "VERSION_CONFLICT" } },
      );
      const winner = results.find(({ status }) => status === 200)?.data;
      expect(winner).toMatchObject({ version: 2 });
      expect((await collection.get()).data).toEqual(winner ?? null);
    });

    test("rejects a duplicate handle without changing the version", async () => {
      const h = handle();
      await api.collections.post(fields(h, "Taken"));
      const created = await api.collections.post({
        ...fields(handle(), "Other"),
      });
      expectDefined(created.data);
      const collection = api.collections({ id: created.data.id });
      const { error, status } = await collection.patch(edit(h, "Other"), {
        headers: { "x-version": created.data.version },
      });
      expect(status).toBe(409);
      expect(error?.value).toMatchObject({
        code: "COLLECTION_HANDLE_ALREADY_EXISTS",
      });
      expect((await collection.get()).data).toEqual(created.data);
    });

    test("with an unknown product writes nothing", async () => {
      const [a] = await createTestProducts(testDb, 1);
      expectDefined(a);
      const created = await api.collections.post({
        ...fields(handle(), "Atomic"),
        productIds: [a.id],
      });
      expectDefined(created.data);
      const { error, status } = await api
        .collections({ id: created.data.id })
        .patch(
          { ...edit(handle(), "Renamed"), productIds: [missingId] },
          { headers: { "x-version": created.data.version } },
        );
      expect(status).toBe(422);
      expect(error?.value).toMatchObject({
        code: "PATCH_REJECTED",
        details: {
          problems: [
            {
              field: "productIds",
              code: "COLLECTION_PRODUCT_NOT_FOUND",
              ids: [missingId],
            },
          ],
        },
      });
      const after = await api.collections({ id: created.data.id }).get();
      expect(after.data).toEqual(created.data);
    });

    test("lists every unresolved reference of one patch", async () => {
      const created = await api.collections.post(fields(handle(), "Listed"));
      expectDefined(created.data);
      const { error } = await api.collections({ id: created.data.id }).patch(
        {
          translations: { update: [{ locale: "en", name: "Missing" }] },
          productIds: [missingId],
        },
        { headers: { "x-version": created.data.version } },
      );
      expect(error).toMatchObject({
        status: 422,
        value: {
          code: "PATCH_REJECTED",
          details: {
            problems: [
              { field: "translations", code: "TRANSLATION_NOT_FOUND" },
              { field: "translations", code: "TRANSLATION_LOCALE_NOT_FOUND" },
              { field: "productIds", code: "COLLECTION_PRODUCT_NOT_FOUND" },
            ],
          },
        },
      });
      expect(
        (await api.collections({ id: created.data.id }).get()).data,
      ).toEqual(created.data);
    });

    test.each(["test", '"1"', "0", "-1", "1.5", "99999999999"])(
      "rejects the invalid x-version %p",
      async (invalid) => {
        const { status } = await api.collections({ id: missingId }).patch(
          edit(handle(), "Invalid"),
          // @ts-expect-error: x-version must be a number
          { headers: { "x-version": invalid } },
        );
        expect(status).toBe(422);
      },
    );

    test("rejects a missing x-version", async () => {
      const { status } = await api.collections({ id: missingId }).patch(
        edit(handle(), "Missing"),
        // @ts-expect-error: x-version is required
        { headers: {} },
      );
      expect(status).toBe(422);
    });

    test.each([
      ["an empty patch", {}],
      ["empty operations", { translations: { create: [], delete: [] } }],
      ["empty references", { products: { add: [], remove: [] } }],
    ])("changes nothing with %s", async (_, body) => {
      const created = await api.collections.post({
        ...fields(handle(), "Empty patch"),
      });
      expectDefined(created.data);
      const empty = await api
        .collections({ id: created.data.id })
        .patch(body, { headers: { "x-version": created.data.version } });
      expect(empty.status).toBe(200);
      expect(empty.data).toEqual(created.data);
      expect(
        (await api.collections({ id: created.data.id }).get()).data,
      ).toEqual(created.data);
    });

    test("names the field a patch does not take", async () => {
      const { error } = await api.collections({ id: missingId }).patch(
        // @ts-expect-error: name is not a field of a collection update
        { name: "Renamed" },
        { headers: { "x-version": 1 } },
      );
      expect(error).toMatchObject({
        status: 422,
        value: {
          property: "/name",
          detail:
            "There is no field name in the body: send only the fields this route documents.",
        },
      });
    });

    test("returns 404 for an unknown collection", async () => {
      const { status, error } = await api
        .collections({ id: missingId })
        .patch(edit(handle(), "Nope"), { headers: { "x-version": 1 } });
      expect(status).toBe(404);
      expect(error?.value).toMatchObject({ code: "COLLECTION_NOT_FOUND" });
    });
  });

  describe("collection DELETE", () => {
    test("returns 404 for an unknown collection", async () => {
      const { status, error } = await api
        .collections({ id: missingId })
        .delete();
      expect(status).toBe(404);
      expect(error?.value).toMatchObject({ code: "COLLECTION_NOT_FOUND" });
    });

    test("removes the collection but not its products", async () => {
      const products = await createTestProducts(testDb, 2);
      const ids = products.map(({ id }) => id);
      const created = await api.collections.post({
        ...fields(handle(), "Gone"),
        productIds: ids,
      });
      expectDefined(created.data);
      const { status } = await api
        .collections({ id: created.data.id })
        .delete();
      expect(status).toBe(200);
      expect(
        (await api.collections({ id: created.data.id }).get()).status,
      ).toBe(404);
      const rows = await testDb.db
        .select({ id: productTable.id })
        .from(productTable)
        .where(inArray(productTable.id, ids));
      expect(rows).toHaveLength(2);
    });
  });

  describe("products PATCH collections", () => {
    const patchCollections = (
      product: { id: string; version: number },
      collections: { add?: string[]; remove?: string[] },
    ) =>
      productsApi
        .products({ id: product.id })
        .patch({ collections }, { headers: { "x-version": product.version } });

    test("appends to added collections, leaves removed ones, the same object as getById", async () => {
      const [a, b] = await createTestProducts(testDb, 2);
      expectDefined(a);
      expectDefined(b);
      const kept = await api.collections.post({
        ...fields(handle(), "Kept"),
        productIds: [b.id],
      });
      const left = await api.collections.post({
        ...fields(handle(), "Left"),
        productIds: [a.id, b.id],
      });
      expectDefined(kept.data);
      expectDefined(left.data);

      const { data, status } = await patchCollections(a, {
        add: [kept.data.id],
        remove: [left.data.id],
      });
      expect(status).toBe(200);
      expectDefined(data);
      expect(data).toMatchObject({
        collectionIds: [kept.data.id],
        version: a.version + 1,
      });
      const byId = await productsApi.products({ id: a.id }).get(query);
      expect(byId.data).toEqual(data);

      const [keptAfter, leftAfter] = await Promise.all([
        api.collections({ id: kept.data.id }).get(),
        api.collections({ id: left.data.id }).get(),
      ]);
      expect(keptAfter.data).toMatchObject({
        productIds: [b.id, a.id],
        version: kept.data.version + 1,
      });
      expect(leftAfter.data).toMatchObject({
        productIds: [b.id],
        version: left.data.version + 1,
      });
    });

    test("adding a collection it is in, or removing one it is not in, writes nothing", async () => {
      const [a] = await createTestProducts(testDb, 1);
      expectDefined(a);
      const created = await api.collections.post({
        ...fields(handle(), "Same"),
        productIds: [a.id],
      });
      expectDefined(created.data);
      const other = await api.collections.post(fields(handle(), "Other"));
      expectDefined(other.data);
      const { data } = await patchCollections(a, {
        add: [created.data.id],
        remove: [other.data.id],
      });
      expect(data).toMatchObject({
        version: a.version,
        collectionIds: [created.data.id],
      });
      expect(
        (await api.collections({ id: created.data.id }).get()).data,
      ).toEqual(created.data);
      expect((await api.collections({ id: other.data.id }).get()).data).toEqual(
        other.data,
      );
    });

    test("with an unknown collection writes nothing", async () => {
      const [a] = await createTestProducts(testDb, 1);
      expectDefined(a);
      const created = await api.collections.post({
        ...fields(handle(), "Atomic product"),
      });
      expectDefined(created.data);
      const { error, status } = await productsApi.products({ id: a.id }).patch(
        {
          translations: {
            update: translated(`renamed ${randomLowerString(8)}`),
          },
          collections: { add: [created.data.id, missingId] },
        },
        { headers: { "x-version": a.version } },
      );
      expect(status).toBe(422);
      expect(error).toMatchObject({
        value: {
          code: "PATCH_REJECTED",
          details: {
            problems: [
              {
                field: "collections",
                code: "PRODUCT_COLLECTION_NOT_FOUND",
                ids: [missingId],
              },
            ],
          },
        },
      });
      const after = await productsApi.products({ id: a.id }).get(query);
      expect(after.data).toMatchObject({
        translations: { [LOCALE]: { name: a.name } },
        version: a.version,
        collectionIds: [],
      });
      expect(
        (await api.collections({ id: created.data.id }).get()).data,
      ).toEqual(created.data);
    });

    test("rejects a collection sent twice across add and remove", async () => {
      const [a] = await createTestProducts(testDb, 1);
      expectDefined(a);
      const { error, status } = await patchCollections(a, {
        add: [missingId],
        remove: [missingId],
      });
      expect(status).toBe(422);
      expect(error?.value).toMatchObject({
        detail: `Collection ${missingId} is sent more than once across add and remove: send it once.`,
        property: "/collections",
      });
    });

    test("concurrent products join the same collection in distinct positions", async () => {
      const products = await createTestProducts(testDb, 6);
      const created = await api.collections.post({
        ...fields(handle(), "Crowded"),
      });
      expectDefined(created.data);
      const collectionId = created.data.id;
      const results = await Promise.all(
        products.map((product) =>
          patchCollections(product, { add: [collectionId] }),
        ),
      );
      expect(results.map(({ status }) => status)).toEqual(
        new Array(products.length).fill(200),
      );
      const { data } = await api.collections({ id: collectionId }).get();
      expect(data?.productIds.toSorted()).toEqual(
        products.map(({ id }) => id).toSorted(),
      );
      expect(data?.version).toBe(created.data.version + products.length);
    });

    test("refuses to join a collection that already holds 100 products", async () => {
      const [joining, ...members] = await createTestProducts(testDb, 101);
      expectDefined(joining);
      const created = await api.collections.post({
        ...fields(handle(), "Full"),
        productIds: members.map(({ id }) => id),
      });
      expectDefined(created.data);
      const { error, status } = await patchCollections(joining, {
        add: [created.data.id],
      });
      expect(status).toBe(409);
      expect(error).toMatchObject({ value: { code: "COLLECTION_FULL" } });
      expect(
        (await api.collections({ id: created.data.id }).get()).data,
      ).toEqual(created.data);
    });

    test("lets one of concurrent products take the last place of a collection", async () => {
      const products = await createTestProducts(testDb, 103);
      const members = products.slice(0, 99);
      const joining = products.slice(99);
      const created = await api.collections.post({
        ...fields(handle(), "Last place"),
        productIds: members.map(({ id }) => id),
      });
      expectDefined(created.data);
      const collectionId = created.data.id;
      const results = await Promise.all(
        joining.map((product) =>
          patchCollections(product, { add: [collectionId] }),
        ),
      );
      expect(results.map(({ status }) => status).toSorted()).toEqual([
        200, 409, 409, 409,
      ]);
      expect(
        results
          .filter(({ status }) => status === 409)
          .map(({ error }) => error),
      ).toMatchObject(
        Array.from({ length: 3 }, () => ({
          value: { code: "COLLECTION_FULL" },
        })),
      );
      const { data } = await api.collections({ id: collectionId }).get();
      expect(data?.productIds).toHaveLength(100);
    });
  });

  describe("products GET ?collection", () => {
    test("lists the collection in its order, filters and sorts", async () => {
      const [a, b, c] = await createTestProducts(testDb, 3);
      const [draft] = await createTestProducts(testDb, 1, "DRAFT");
      expectDefined(a);
      expectDefined(b);
      expectDefined(c);
      expectDefined(draft);
      const h = handle();
      await api.collections.post({
        ...fields(h, "Listing"),
        productIds: [c.id, draft.id, a.id],
      });

      const curated = await productsApi.products.get({
        query: { locale: LOCALE, collection: h },
      });
      expect(curated.data?.map(({ id }) => id)).toEqual([c.id, draft.id, a.id]);

      const published = await productsApi.products.get({
        query: { locale: LOCALE, collection: h, status: "PUBLISHED", take: 1 },
      });
      expect(published.data?.map(({ id }) => id)).toEqual([c.id]);

      const byName = await productsApi.products.get({
        query: {
          locale: LOCALE,
          collection: h,
          sortBy: "name",
          sortDir: "asc",
        },
      });
      expect(byName.data?.map(({ name }) => name)).toEqual(
        [c, draft, a].map(({ name }) => name).sort(),
      );

      const unknown = await productsApi.products.get({
        query: { locale: LOCALE, collection: handle() },
      });
      expect(unknown.data).toEqual([]);
    });
  });
});

afterAll(() => expectNoDrift(testDb));
