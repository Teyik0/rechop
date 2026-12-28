import { describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { discountRouter } from "@rechop/server/modules/discounts";
import type * as DiscountModel from "@rechop/server/modules/discounts/model";
import { and, eq, inArray } from "drizzle-orm";

import {
  collectionTable,
  collectionTranslationTable,
  discountCodeTable,
  discountTable,
  discountTranslationTable,
  localeTable,
  productTranslationTable,
} from "../drizzle/schema";
import { testDb } from "./setup";
import {
  createSessionCookie,
  createTestStock,
  createTestVariant,
  delivery,
  expectDefined,
  expectNoDrift,
  LOCALE,
  mockStripe,
  named,
  randomLowerString,
  runBlocked,
} from "./utils/helper";
import { createShopper } from "./utils/shoppers";

const GENERATED = /^GEN-[A-HJKMNP-Z2-9]{6}$/u;
const PAGED = /^PAGE-/u;

await mockStripe();
const headers = { cookie: await createSessionCookie(testDb) };
const api = treaty(discountRouter, { headers });

describe.concurrent("Discount routes", () => {
  const missingId = "00000000-0000-4000-8000-000000000000";
  const code = () => `R${randomLowerString(12).toUpperCase()}`;
  const NAME = "route discount";
  const base = {
    kind: "PERCENT",
    percent: 10,
    appliesTo: "ORDER",
  } as const;

  const create = async (body: Partial<DiscountModel.postBody> = {}) => {
    const { data, error } = await api.discounts.post({
      translations: named(NAME),
      ...base,
      codes: { code: code() },
      ...body,
    } as DiscountModel.postBody);
    expectDefined(data);
    expect(error).toBeNull();
    return data;
  };

  const ruleOf = (discount: DiscountModel.discountResult) => ({
    kind: discount.kind,
    percent: discount.percent,
    amounts: discount.amounts,
    storeIds: discount.storeIds,
    appliesTo: discount.appliesTo,
    targets: discount.targets.map(({ type, id }) => ({ [`${type}Id`]: id })),
    oncePerCustomer: discount.oncePerCustomer,
    active: discount.active,
    startsAt: discount.startsAt,
    endsAt: discount.endsAt,
  });

  test("creates, reads and lists a discount with the same shape", async () => {
    const created = await create({
      amounts: [{ currency: "EUR", minSubtotal: 2000 }],
    });
    expect(created).toMatchObject({
      ...base,
      name: { [LOCALE]: NAME },
      amounts: [{ currency: "EUR", value: null, minSubtotal: 2000 }],
      storeIds: null,
      state: "live",
      version: 1,
      targets: [],
      codes: [{ used: 0, usageLimit: null }],
      reach: { products: 0, variants: 0 },
      stats: { orders: 0, pending: 0, discountGiven: [], revenue: [] },
    });
    const { data: read } = await api.discounts({ id: created.id }).get();
    expect(read).toEqual(created);
    const first = created.codes[0]?.code as string;
    const { data: listed } = await api.discounts.get({ query: { q: first } });
    expect(listed).toEqual([
      expect.objectContaining({
        id: created.id,
        state: "live",
        codes: { count: 1, first, used: 0, limit: null },
        targets: [],
      }),
    ]);
    const { data: automatic } = await api.discounts.get({
      query: { q: first, automatic: true },
    });
    expect(automatic).toEqual([]);
  });

  test.each([
    [{ percent: 150 }],
    [{ percent: undefined }],
    [{ kind: "AMOUNT", percent: undefined }],
    [{ kind: "AMOUNT", percent: undefined, amounts: [] }],
    [
      {
        kind: "AMOUNT",
        percent: undefined,
        amounts: [{ currency: "EUR", value: 0, minSubtotal: 0 }],
      },
    ],
    [
      {
        kind: "AMOUNT",
        percent: undefined,
        amounts: [
          { currency: "EUR", value: 500, minSubtotal: 0 },
          { currency: "GBP", minSubtotal: 2500 },
        ],
      },
    ],
    [
      {
        kind: "AMOUNT",
        percent: undefined,
        amounts: [
          { currency: "EUR", value: 500, minSubtotal: 0 },
          { currency: "EUR", value: 400, minSubtotal: 0 },
        ],
      },
    ],
    [{ amounts: [{ currency: "EUR", value: 500, minSubtotal: 0 }] }],
    [{ amounts: [{ currency: "EUR", minSubtotal: 0 }] }],
    [{ amounts: [{ currency: "GBP" }] }],
    [{ kind: "FREE_SHIPPING", percent: 10 }],
    [{ storeIds: [] }],
    [{ storeIds: [missingId, missingId] }],
    [{ appliesTo: "ITEMS" }],
    [{ appliesTo: "ORDER", targets: [{ productId: missingId }] }],
    [
      {
        appliesTo: "ITEMS",
        targets: [{ productId: missingId }, { productId: missingId }],
      },
    ],
    [{ startsAt: new Date("2030-01-02"), endsAt: new Date("2030-01-01") }],
    [{ codes: { code: "lower" } }],
    [{ translations: named("   ") }],
    [{ codes: { count: 5, prefix: "x", length: 6 } }],
  ])("rejects a malformed rule: %j", async (body) => {
    const { error } = await api.discounts.post({
      translations: named(NAME),
      ...base,
      codes: { code: code() },
      ...body,
    } as DiscountModel.postBody);
    expect(error?.status).toBe(422);
  });

  test("rejects a taken code, a missing target and a past end without writing", async () => {
    const taken = (await create()).codes[0]?.code as string;
    const name = `rejected ${code()}`;
    const fresh = [code(), code()];
    const duplicate = await api.discounts.post({
      ...base,
      translations: named(name),
      codes: { code: taken },
    });
    expect(duplicate.error?.value).toMatchObject({
      code: "DISCOUNT_CODE_ALREADY_EXISTS",
    });
    const missing = await api.discounts.post({
      ...base,
      appliesTo: "ITEMS",
      translations: named(name),
      targets: [{ variantId: missingId }],
      codes: { code: fresh[0] as string },
    });
    expect(missing.error?.value).toMatchObject({
      code: "DISCOUNT_TARGET_NOT_FOUND",
    });
    const past = await api.discounts.post({
      ...base,
      translations: named(name),
      endsAt: new Date(Date.now() - 60_000),
      codes: { code: fresh[1] as string },
    });
    expect(past.error?.value).toMatchObject({
      code: "DISCOUNT_PERIOD_INVALID",
    });
    expect(
      await testDb.db.$count(
        discountTranslationTable,
        eq(discountTranslationTable.name, name),
      ),
    ).toBe(0);
    expect(
      await testDb.db.$count(
        discountCodeTable,
        inArray(discountCodeTable.code, fresh),
      ),
    ).toBe(0);
  });

  test("labels its targets and counts the variants it reaches", async () => {
    const [variant, other] = await Promise.all([
      createTestVariant(testDb),
      createTestVariant(testDb),
    ]);
    const stock = await createTestStock(testDb);
    const created = await create({
      appliesTo: "ITEMS",
      targets: [
        { variantId: variant.id },
        { productId: other.productId },
        { inventoryId: stock.id },
      ],
    });
    const [product] = await testDb.db
      .select({ name: productTranslationTable.name })
      .from(productTranslationTable)
      .where(
        and(
          eq(productTranslationTable.productId, other.productId),
          eq(productTranslationTable.locale, LOCALE),
        ),
      );
    expect(created.targets).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: "variant", id: variant.id }),
        {
          type: "product",
          role: "BUY",
          id: other.productId,
          name: product?.name,
          detail: null,
        },
        {
          type: "inventory",
          role: "BUY",
          id: stock.id,
          name: stock.name,
          detail: "Shared",
        },
      ]),
    );
    expect(created.reach).toEqual({ products: 2, variants: 2 });
    const { data: found } = await api.discounts.targets.get({
      query: { q: stock.name },
    });
    expect(found).toEqual([
      { type: "inventory", id: stock.id, name: stock.name, detail: "Shared" },
    ]);
    const { data: bySku } = await api.discounts.targets.get({
      query: { q: variant.sku as string },
    });
    expect(bySku).toEqual([
      expect.objectContaining({ type: "variant", id: variant.id }),
    ]);
  });

  test("replaces the rule under its version and refuses a stale one", async () => {
    const created = await create();
    const variant = await createTestVariant(testDb);
    const patched = await api.discounts({ id: created.id }).patch(
      {
        ...ruleOf(created),
        kind: "AMOUNT",
        percent: null,
        amounts: [{ currency: "EUR", value: 500, minSubtotal: 0 }],
        appliesTo: "ITEMS",
        targets: [{ variantId: variant.id }],
        active: false,
      } as DiscountModel.patchBody,
      { headers: { "x-version": 1 } },
    );
    expect(patched.data).toMatchObject({
      kind: "AMOUNT",
      percent: null,
      amounts: [{ currency: "EUR", value: 500, minSubtotal: 0 }],
      appliesTo: "ITEMS",
      active: false,
      state: "disabled",
      version: 2,
      targets: [{ type: "variant", id: variant.id }],
    });
    const stale = await api
      .discounts({ id: created.id })
      .patch(ruleOf(created) as DiscountModel.patchBody, {
        headers: { "x-version": 1 },
      });
    expect(stale.error?.value).toMatchObject({
      code: "VERSION_CONFLICT",
      version: 2,
    });
    const missing = await api
      .discounts({ id: missingId })
      .patch(ruleOf(created) as DiscountModel.patchBody, {
        headers: { "x-version": 1 },
      });
    expect(missing.error?.value).toMatchObject({ code: "DISCOUNT_NOT_FOUND" });
  });

  test("a PATCH that changes nothing keeps the version, a stale one is still refused", async () => {
    const variant = await createTestVariant(testDb);
    const created = await create({
      appliesTo: "ITEMS",
      targets: [{ variantId: variant.id }],
      amounts: [{ currency: "EUR", minSubtotal: 2000 }],
      combinable: true,
    });
    const same = {
      ...ruleOf(created),
      combinable: created.combinable,
      translations: { update: [{ locale: LOCALE, name: NAME }] },
    } as DiscountModel.patchBody;
    const first = await api
      .discounts({ id: created.id })
      .patch(same, { headers: { "x-version": created.version } });
    expect(first.error).toBeNull();
    expect(first.data).toMatchObject({
      version: created.version,
      updatedAt: created.updatedAt,
      combinable: true,
      targets: [{ type: "variant", id: variant.id }],
    });
    const again = await api
      .discounts({ id: created.id })
      .patch(same, { headers: { "x-version": created.version } });
    expect(again.data?.version).toBe(created.version);
    const changed = await api
      .discounts({ id: created.id })
      .patch(
        { ...same, combinable: false },
        { headers: { "x-version": created.version } },
      );
    expect(changed.data).toMatchObject({
      combinable: false,
      version: created.version + 1,
    });
    const stale = await api
      .discounts({ id: created.id })
      .patch(same, { headers: { "x-version": created.version } });
    expect(stale.error?.value).toMatchObject({
      code: "VERSION_CONFLICT",
      version: created.version + 1,
    });
  });

  test("takes back a free shipping rule as it reads it, null percent included", async () => {
    const created = await create({ kind: "FREE_SHIPPING", percent: undefined });
    expect(created.percent).toBeNull();
    const { data, error } = await api
      .discounts({ id: created.id })
      .patch(ruleOf(created) as DiscountModel.patchBody, {
        headers: { "x-version": 1 },
      });
    expect(error).toBeNull();
    expect(data).toMatchObject({ kind: "FREE_SHIPPING", percent: null });
  });

  test("the database refuses a percentage without a percent, or an amount with one", async () => {
    await Promise.all(
      (
        [
          { kind: "PERCENT" },
          { kind: "BUY_GET", getQuantity: 1 },
          { kind: "AMOUNT", percent: 10 },
        ] as const
      ).map((rule) =>
        expect(
          (async () =>
            await testDb.db.insert(discountTable).values({
              id: Bun.randomUUIDv7(),
              ...rule,
              appliesTo: "ORDER",
            }))(),
        ).rejects.toThrow(),
      ),
    );
  });

  test("names the field at fault in a generated batch of codes", async () => {
    const { error } = await api
      .discounts({ id: Bun.randomUUIDv7() })
      .codes.post({ count: 0, length: 8, prefix: "GEN-" });
    expect(error).toMatchObject({
      status: 422,
      value: { detail: "must be >= 1", property: "/count" },
    });
  });

  test("generates unique codes and deletes only the unused ones", async () => {
    const created = await create();
    const { data: generated } = await api
      .discounts({ id: created.id })
      .codes.post({ count: 30, prefix: "GEN-", length: 6, usageLimit: 1 });
    expectDefined(generated);
    const fresh = generated.codes.filter(
      ({ code: value }) => value !== created.codes[0]?.code,
    );
    expect(fresh).toHaveLength(30);
    for (const { code: value, usageLimit } of fresh) {
      expect(value).toMatch(GENERATED);
      expect(usageLimit).toBe(1);
    }
    const [used, unused] = fresh;
    expectDefined(used);
    expectDefined(unused);
    const variant = await createTestVariant(testDb);
    const shopper = await createShopper(testDb);
    const order = await shopper.order({
      items: [{ variantId: variant.id, quantity: 1 }],
      delivery,
      locale: LOCALE,
      discountCode: used.code,
    });
    expect(order.status).toBe(201);
    const blocked = await api
      .discounts({ id: created.id })
      .codes({ codeId: used.id })
      .delete();
    expect(blocked.error?.value).toMatchObject({ code: "DISCOUNT_IN_USE" });
    const { data: left } = await api
      .discounts({ id: created.id })
      .codes({ codeId: unused.id })
      .delete();
    expect(left?.codes).toHaveLength(30);
    expect(left?.stats).toMatchObject({ orders: 1, pending: 1 });
    const kept = await api.discounts({ id: created.id }).delete();
    expect(kept.error?.value).toMatchObject({ code: "DISCOUNT_IN_USE" });
    const { data: listed } = await api.discounts.get({
      query: { q: used.code },
    });
    expect(listed?.[0]?.codes).toMatchObject({
      count: 30,
      used: 1,
      limit: null,
    });
  });

  test("shows the newest 500 codes and pages the others", async () => {
    const created = await create();
    const one = api.discounts({ id: created.id });
    await one.codes.post({ count: 500, prefix: "PAGE-", length: 8 });
    const { data: last } = await one.codes.post({ code: code() });
    expectDefined(last);
    expect(last.codeCount).toBe(502);
    expect(last.codes).toHaveLength(500);
    expect(last.codes[0]?.code).not.toMatch(PAGED);
    const { data: first } = await one.codes.get({ query: { take: 300 } });
    expectDefined(first);
    const { data: rest } = await one.codes.get({
      query: { after: first.at(-1)?.id as string },
    });
    expectDefined(rest);
    expect(first.slice(0, 2)).toEqual(last.codes.slice(0, 2));
    expect(new Set([...first, ...rest].map(({ id }) => id)).size).toBe(502);
    const missing = await api
      .discounts({ id: missingId })
      .codes.get({ query: {} });
    expect(missing.error?.value).toMatchObject({ code: "DISCOUNT_NOT_FOUND" });
  });

  test("replacing the targets while one is deleted fails cleanly instead of deadlocking", async () => {
    const collectionId = Bun.randomUUIDv7();
    await testDb.db.transaction(async (tx) => {
      await tx
        .insert(collectionTable)
        .values({ id: collectionId, handle: `c-${randomLowerString()}` });
      await tx.insert(collectionTranslationTable).values({
        collectionId,
        locale: LOCALE,
        name: "collection",
      });
    });
    const created = await create({
      appliesTo: "ITEMS",
      targets: [{ collectionId }],
    });
    const deleted = eq(collectionTable.id, collectionId);
    const outcome = await runBlocked(
      testDb,
      (tx) => tx.select().from(collectionTable).where(deleted).for("update"),
      () =>
        api
          .discounts({ id: created.id })
          .patch(
            { ...ruleOf(created), targets: [{ collectionId }] },
            { headers: { "x-version": 1 } },
          ),
      (tx) => tx.delete(collectionTable).where(deleted),
    );
    expect(outcome.error?.value).toMatchObject({
      code: "DISCOUNT_TARGET_NOT_FOUND",
    });
    const { data: ended } = await api.discounts({ id: created.id }).get();
    expect(ended).toMatchObject({ version: 1, targets: [], state: "ended" });
    const shopper = await createShopper(testDb);
    const order = await shopper.order({
      items: [{ variantId: (await createTestVariant(testDb)).id, quantity: 1 }],
      delivery,
      locale: LOCALE,
      discountCode: created.codes[0]?.code,
    });
    expect(order.error?.value).toMatchObject({
      code: "DISCOUNT_NOT_APPLICABLE",
    });
    await expectNoDrift(testDb);
  });

  test("deletes an unused discount, then it is gone", async () => {
    const created = await create();
    const deleted = await api.discounts({ id: created.id }).delete();
    expect(deleted.status).toBe(200);
    const { error } = await api.discounts({ id: created.id }).get();
    expect(error?.value).toMatchObject({ code: "DISCOUNT_NOT_FOUND" });
    const again = await api.discounts({ id: created.id }).delete();
    expect(again.error?.value).toMatchObject({ code: "DISCOUNT_NOT_FOUND" });
  });

  test("filters the list by state and counts the states in the facets", async () => {
    const tag = `facet ${randomLowerString()}`;
    await Promise.all([
      create({ translations: named(tag) }),
      create({ translations: named(tag), active: false }),
      create({
        translations: named(tag),
        startsAt: new Date(Date.now() + 86_400_000),
      }),
      create({
        translations: named(tag),
        codes: { code: code(), usageLimit: 1 },
      }),
    ]);
    const { data: facets } = await api.discounts.facets.get({
      query: { q: tag },
    });
    expect(facets?.state).toEqual({
      all: 4,
      live: 2,
      scheduled: 1,
      ended: 0,
      used_up: 0,
      disabled: 1,
    });
    const { data: disabled } = await api.discounts.get({
      query: { q: tag, state: "disabled" },
    });
    expect(disabled?.map(({ state }) => state)).toEqual(["disabled"]);
  });

  test("is for admins only", async () => {
    const userApi = treaty(discountRouter, {
      headers: { cookie: await createSessionCookie(testDb, "customer") },
    });
    const { error } = await userApi.discounts.get();
    expect(error?.status).toBe(403);
  });

  test("names a discount in each language, edits one and keeps every enabled one", async () => {
    const other = "hy";
    await testDb.db
      .insert(localeTable)
      .values({ code: other, searchConfig: "simple" })
      .onConflictDoNothing();
    const created = await create({
      translations: [
        { locale: LOCALE, name: "Été" },
        { locale: other, name: "Sumar" },
      ],
    });
    expect(created.name).toEqual({ [LOCALE]: "Été", [other]: "Sumar" });
    const renamed = await api.discounts({ id: created.id }).patch(
      {
        ...(ruleOf(created) as DiscountModel.patchBody),
        translations: {
          update: [{ locale: LOCALE, name: "Summer" }],
          delete: [other],
        },
      },
      { headers: { "x-version": 1 } },
    );
    expect(renamed.data?.name).toEqual({ [LOCALE]: "Summer" });
    const required = await api.discounts({ id: created.id }).patch(
      {
        ...(ruleOf(created) as DiscountModel.patchBody),
        translations: { delete: [LOCALE] },
      },
      { headers: { "x-version": 2 } },
    );
    expect(required.error?.value).toMatchObject({
      code: "TRANSLATION_REQUIRED",
    });
    const missing = await api.discounts.post({
      ...base,
      translations: [{ locale: other, name: "Only" }],
      codes: { code: code() },
    });
    expect(missing.error?.value).toMatchObject({
      code: "TRANSLATION_MISSING",
    });
    const { data: listed } = await api.discounts.get({
      query: { q: "Summer" },
    });
    expect(listed?.map(({ id }) => id)).toContain(created.id);
  });
});
