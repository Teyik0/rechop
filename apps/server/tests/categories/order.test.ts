import { describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { categoryRouter } from "@rechop/server/modules/categories";
import { storeRouter } from "@rechop/server/modules/stores";

import { categoryTable } from "../../drizzle/schema";
import { testDb } from "../setup";
import {
  createMember,
  createShop,
  expectDefined,
  file,
  LOCALE,
  mockUtapi,
  named,
  race,
} from "../utils/helper";

await mockUtapi();
const image = `${import.meta.dir}/../public/cumin.webp`;
const DISHES = ["entrées", "plats", "desserts", "boissons"] as const;

const menu = async (member?: { cookie: string }) => {
  const { cookie } = member ?? (await createMember(testDb));
  const { categories } = treaty(categoryRouter, { headers: { cookie } });
  const ids = {} as Record<(typeof DISHES)[number], string>;
  for (const name of DISHES) {
    // biome-ignore lint/performance/noAwaitInLoops: a category comes after the ones created before it
    const { data, error } = await categories.post({
      translations: named(name),
      file: file(image),
    });
    expect(error).toBeNull();
    expectDefined(data);
    ids[name] = data.id;
  }
  const listed = async () => {
    const { data } = await categories.get({ query: { locale: LOCALE } });
    return data?.map(({ name }) => name);
  };
  const move = async (
    name: (typeof DISHES)[number],
    position: number,
    version = 1,
  ) =>
    await categories({ id: ids[name] }).patch(
      { position },
      { headers: { "x-version": version } },
    );
  return { categories, ids, listed, move };
};

describe.concurrent("Category order", () => {
  test("lists the categories as they were created, not by name", async () => {
    const { listed } = await menu();
    expect(await listed()).toEqual([...DISHES]);
  });

  test("moves one up, down and past the end, and keeps the others in order", async () => {
    const { categories, listed, move } = await menu();
    const first = await move("boissons", 0);
    expect(first.data).toMatchObject({ version: 2 });
    expect(first.data).not.toHaveProperty("position");
    expect(await listed()).toEqual([
      "boissons",
      "entrées",
      "plats",
      "desserts",
    ]);
    await move("boissons", 2, 2);
    expect(await listed()).toEqual([
      "entrées",
      "plats",
      "boissons",
      "desserts",
    ]);
    await move("entrées", 99);
    expect(await listed()).toEqual([
      "plats",
      "boissons",
      "desserts",
      "entrées",
    ]);
    const page = await categories.get({
      query: { locale: LOCALE, take: 2, skip: 1 },
    });
    expect(page.data?.map(({ name }) => name)).toEqual([
      "boissons",
      "desserts",
    ]);
  });

  test("changes nothing when the category is already there", async () => {
    const { listed, move } = await menu();
    expect((await move("plats", 1)).data?.version).toBe(1);
    expect((await move("boissons", 99)).data?.version).toBe(1);
    expect(await listed()).toEqual([...DISHES]);
  });

  test("refuses a stale version and a negative place", async () => {
    const { listed, move } = await menu();
    expect((await move("plats", 0, 7)).status).toBe(409);
    expect((await move("plats", -1)).status).toBe(422);
    expect(await listed()).toEqual([...DISHES]);
  });

  test("adds a category last, also after one was deleted", async () => {
    const { categories, ids, listed, move } = await menu();
    await categories({ id: ids.plats }).delete();
    await categories.post({ translations: named("menus"), file: file(image) });
    expect(await listed()).toEqual([
      "entrées",
      "desserts",
      "boissons",
      "menus",
    ]);
    await move("boissons", 1);
    expect(await listed()).toEqual([
      "entrées",
      "boissons",
      "desserts",
      "menus",
    ]);
  });

  test("leaves the order of another merchant alone", async () => {
    const [mine, theirs] = await Promise.all([menu(), menu()]);
    await mine.move("boissons", 0);
    expect(await theirs.listed()).toEqual([...DISHES]);
  });

  test("shows customers the same order", async () => {
    const member = await createMember(testDb);
    const store = await createShop(member.cookie);
    const { move } = await menu(member);
    await move("desserts", 0);
    const { data } = await treaty(storeRouter)
      .stores({ storeId: store.id })
      .categories.get({ query: { locale: LOCALE } });
    expect(data?.map(({ name }) => name)).toEqual([
      "desserts",
      "entrées",
      "plats",
      "boissons",
    ]);
  });

  test("applies two moves made at once, one after the other", async () => {
    const { ids, listed, move } = await menu();
    const results = await race(
      testDb,
      categoryTable,
      Object.values(ids).toSorted()[0] as string,
      () => move("boissons", 0),
      () => move("entrées", 99),
    );
    expect(results.map(({ status }) => status)).toEqual([200, 200]);
    expect(await listed()).toEqual([
      "boissons",
      "plats",
      "desserts",
      "entrées",
    ]);
  });
});
