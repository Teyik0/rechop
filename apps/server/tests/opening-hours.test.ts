import { describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import {
  locationRouter,
  stockPoolRouter,
} from "@rechop/server/modules/locations";
import { MAX_EXCEPTIONS } from "@rechop/server/modules/locations/constants";
import type * as LocationModel from "@rechop/server/modules/locations/model";
import {
  addDays,
  isoDay,
  localNow,
  openState,
  withIsoDays,
} from "@rechop/server/modules/locations/opening-hours";
import { storeRouter } from "@rechop/server/modules/stores";

import { locationTable } from "../drizzle/schema";
import { spiceWorldStoreId, testDb } from "./setup";
import {
  createMember,
  createSessionCookie,
  expectDefined,
  LOCALE,
  race,
  randomLowerString,
} from "./utils/helper";
import { recordPurges } from "./utils/storefront";

const member = { headers: { cookie: await createSessionCookie(testDb) } };
const { locations } = treaty(locationRouter, member);
const pools = treaty(stockPoolRouter, member)["stock-pools"];
const { stores } = treaty(storeRouter, member);
const anyone = treaty(storeRouter);

const SPLIT = [
  { opens: "10:00", closes: "13:00" },
  { opens: "14:30", closes: "19:00" },
];
const HOURS: LocationModel.hours = {
  timeZone: "Europe/Paris",
  week: {
    mon: [],
    tue: SPLIT,
    wed: SPLIT,
    thu: SPLIT,
    fri: SPLIT,
    sat: [{ opens: "10:00", closes: "19:00" }],
    sun: [],
  },
};
const ADDRESS = {
  line1: "12 rue Mercière",
  postalCode: "69002",
  city: "Lyon",
  country: "FR" as const,
};
const today = localNow("Europe/Paris", new Date()).date;
const inDays = (days: number) => addDays(today, days);
const closed = (from: number, to: number, label: string | null = null) => ({
  startsOn: inDays(from),
  endsOn: inDays(to),
  label,
  ranges: [],
});

const openPlace = async (publish = true) => {
  const { data: location } = await locations.post({
    name: `Boutique ${randomLowerString(10)}`,
  });
  expectDefined(location);
  const { data: pool } = await pools.post({
    name: `Groupe ${randomLowerString(10)}`,
    locations: [location.id],
  });
  expectDefined(pool);
  const handle = `hours-${randomLowerString(10)}`;
  const { data: store } = await stores.post({
    name: handle,
    handle,
    locales: [LOCALE],
    defaultLocale: LOCALE,
    currency: "EUR",
    prices: { shareWith: spiceWorldStoreId },
    stockPoolId: pool.id,
  });
  expectDefined(store);
  const place = locations({ locationId: location.id });
  if (publish) {
    const { error } = await place.patch({ hours: HOURS });
    expect(error).toBeNull();
  }
  const published = async () => {
    const { data, error } = await anyone
      .stores({ storeId: store.id })
      .locations.get();
    expect(error).toBeNull();
    expectDefined(data);
    return data.map(withIsoDays);
  };
  return { location, place, pool, published, store };
};

const periods = (location: { exceptions: LocationModel.exception[] } | null) =>
  location?.exceptions.map(({ startsOn, endsOn }) => [
    isoDay(startsOn),
    isoDay(endsOn),
  ]);

describe.concurrent("Opening hours", () => {
  test("a store shows a location once it publishes hours, and hides it again without them", async () => {
    const { location, place, published, store } = await openPlace(false);
    expect(location).toMatchObject({
      address: null,
      hours: null,
      exceptions: [],
    });
    const renamed = await recordPurges(() =>
      place.patch({ name: `${location.name} bis` }),
    );
    expect(renamed.stale).toEqual([]);
    expect(await published()).toEqual([]);

    const opened = await recordPurges(() =>
      place.patch({
        name: location.name,
        address: ADDRESS,
        hours: HOURS,
        exceptions: { create: [closed(3, 17, "Congés")] },
      }),
    );
    expect(opened.result.error).toBeNull();
    expect(opened.stale).toEqual([`store:${store.id}`]);
    expect(await published()).toEqual([
      {
        id: location.id,
        name: location.name,
        address: ADDRESS,
        hours: HOURS,
        exceptions: [{ ...closed(3, 17, "Congés"), id: expect.any(String) }],
      },
    ]);

    const hidden = await recordPurges(() => place.patch({ hours: null }));
    expect(hidden.stale).toEqual([`store:${store.id}`]);
    expect(await published()).toEqual([]);
    const { data: again } = await place.patch({ hours: HOURS });
    expect(again?.exceptions).toEqual([]);
  });

  test("an edit that changes nothing keeps the location and the site as they are", async () => {
    const { place } = await openPlace();
    const { data: before } = await place.patch({
      exceptions: { create: [closed(1, 2)] },
    });
    const [exception] = before?.exceptions ?? [];
    expectDefined(exception);
    const same = await recordPurges(() =>
      place.patch({
        hours: HOURS,
        exceptions: { update: [{ id: exception.id, ranges: [] }], delete: [] },
      }),
    );
    expect(same.result.error).toBeNull();
    expect(same.stale).toEqual([]);
    expect(same.result.data?.updatedAt).toEqual(before?.updatedAt);
  });

  test("edits exceptions one by one, and two can swap their dates in one call", async () => {
    const { place } = await openPlace();
    const { data: created } = await place.patch({
      exceptions: { create: [closed(10, 12), closed(5, 5), closed(20, 20)] },
    });
    expect(periods(created)).toEqual([
      [inDays(5), inDays(5)],
      [inDays(10), inDays(12)],
      [inDays(20), inDays(20)],
    ]);
    const [day, week, last] = created?.exceptions ?? [];
    expectDefined(day);
    expectDefined(week);
    expectDefined(last);
    const { data: swapped, error } = await place.patch({
      exceptions: {
        update: [
          { id: day.id, startsOn: inDays(10), endsOn: inDays(12) },
          {
            id: week.id,
            startsOn: inDays(5),
            endsOn: inDays(5),
            ranges: [{ opens: "10:00", closes: "24:00" }],
          },
        ],
        delete: [last.id],
      },
    });
    expect(error).toBeNull();
    expect(swapped?.exceptions).toMatchObject([
      { id: week.id, ranges: [{ opens: "10:00", closes: "24:00" }] },
      { id: day.id, ranges: [] },
    ]);
  });

  test("refuses two exceptions on one day, in one call, in two calls and at the same time", async () => {
    const { location, place } = await openPlace();
    expect(
      (
        await place.patch({
          exceptions: { create: [closed(1, 4), closed(4, 6)] },
        })
      ).error,
    ).toMatchObject({ status: 409, value: { code: "EXCEPTIONS_OVERLAP" } });

    const add = (from: number, to: number) =>
      place.patch({ exceptions: { create: [closed(from, to)] } });
    const answers = await race(
      testDb,
      locationTable,
      location.id,
      () => add(1, 4),
      () => add(3, 6),
    );
    expect(answers.map(({ status }) => status).toSorted()).toEqual([200, 409]);
    expect((await add(2, 5)).error?.value).toMatchObject({
      code: "EXCEPTIONS_OVERLAP",
    });
    expect((await place.get()).data?.exceptions).toHaveLength(1);
  });

  test("lists every exception that does not resolve, and saves nothing", async () => {
    const { place } = await openPlace();
    const [ghost, other] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()];
    const { error } = await place.patch({
      name: "Jamais enregistré",
      exceptions: {
        create: [closed(-9, -3)],
        update: [{ id: ghost, label: "Travaux" }],
        delete: [other],
      },
    });
    expect(error).toMatchObject({
      status: 422,
      value: {
        code: "PATCH_REJECTED",
        details: {
          problems: [
            {
              code: "EXCEPTION_NOT_FOUND",
              field: "exceptions.update",
              ids: [ghost],
            },
            {
              code: "EXCEPTION_NOT_FOUND",
              field: "exceptions.delete",
              ids: [other],
            },
            { code: "EXCEPTION_PAST", field: "exceptions.create" },
          ],
        },
      },
    });
    expect((await place.get()).data?.name).not.toBe("Jamais enregistré");
  });

  test("refuses an exception without a week, one that ends before it starts, and one too many", async () => {
    const { place } = await openPlace(false);
    const create = [closed(1, 1)];
    expect((await place.patch({ exceptions: { create } })).error).toMatchObject(
      { status: 409, value: { code: "HOURS_MISSING" } },
    );
    expect(
      (
        await place.patch({
          hours: HOURS,
          exceptions: { create: [closed(5, 2)] },
        })
      ).error,
    ).toMatchObject({ status: 422, value: { code: "EXCEPTION_DATES" } });

    const many = Array.from({ length: MAX_EXCEPTIONS }, (_, index) =>
      closed(index, index),
    );
    const { data } = await place.patch({
      hours: HOURS,
      exceptions: { create: many },
    });
    expect(data?.exceptions).toHaveLength(MAX_EXCEPTIONS);
    expect(
      (await place.patch({ exceptions: { create: [closed(90, 90)] } })).error,
    ).toMatchObject({ status: 409, value: { code: "EXCEPTION_LIMIT" } });
  });

  test.each([
    [
      "a range that closes before it opens",
      [{ opens: "19:00", closes: "10:00" }],
    ],
    [
      "ranges that touch",
      [
        { opens: "10:00", closes: "13:00" },
        { opens: "13:00", closes: "19:00" },
      ],
    ],
    ["an hour that does not exist", [{ opens: "10:00", closes: "25:00" }]],
    [
      "a fourth range",
      ["08", "10", "12", "14"].map((hour) => ({
        opens: `${hour}:00`,
        closes: `${hour}:30`,
      })),
    ],
  ])("refuses %s", async (_, mon) => {
    const { place } = await openPlace(false);
    const { status } = await place.patch({
      hours: { ...HOURS, week: { ...HOURS.week, mon } },
    });
    expect(status).toBe(422);
  });

  test("refuses an unknown time zone and a postal code of another country", async () => {
    const { place } = await openPlace(false);
    expect(
      (await place.patch({ hours: { ...HOURS, timeZone: "Europe/Lyon" } }))
        .status,
    ).toBe(422);
    expect(
      (await place.patch({ address: { ...ADDRESS, postalCode: "SW1A 1AA" } }))
        .status,
    ).toBe(422);
  });

  test("keeps the hours of one merchant away from another", async () => {
    const { location, published } = await openPlace();
    const { cookie } = await createMember(testDb);
    const theirs = treaty(locationRouter, { headers: { cookie } }).locations;
    const theirPlace = theirs({ locationId: location.id });
    expect((await theirPlace.patch({ hours: null })).status).toBe(404);
    const { data: shown } = await anyone
      .stores({ storeId: spiceWorldStoreId })
      .locations.get();
    expect(shown?.map(({ id }) => id)).not.toContain(location.id);
    expect(await published()).toHaveLength(1);
  });

  test("a store stops showing a deleted location, or one its pool no longer lists", async () => {
    const { location, place, pool, published, store } = await openPlace();
    const { data: spare } = await locations.post({
      name: `Dépôt ${randomLowerString(10)}`,
    });
    expectDefined(spare);
    await pools({ stockPoolId: pool.id }).patch({
      locations: [spare.id, location.id],
    });
    const removed = await recordPurges(() => place.delete());
    expect(removed.result.error).toBeNull();
    expect(removed.stale).toEqual([`store:${store.id}`]);
    expect(await published()).toEqual([]);
  });
});

describe("openState", () => {
  const place = {
    hours: HOURS,
    exceptions: [
      {
        id: "eve",
        startsOn: "2026-12-24",
        endsOn: "2026-12-24",
        label: null,
        ranges: [{ opens: "10:00", closes: "16:00" }],
      },
      {
        id: "holidays",
        startsOn: "2026-12-25",
        endsOn: "2027-01-04",
        label: "Congés",
        ranges: [],
      },
    ],
  };

  test.each([
    ["2026-12-22T09:00:00Z", "closes 13:00"],
    ["2026-12-22T11:59:00Z", "closes 13:00"],
    ["2026-12-22T12:00:00Z", "2026-12-22 14:30"],
    ["2026-12-22T13:30:00Z", "closes 19:00"],
    ["2026-12-24T14:59:00Z", "closes 16:00"],
    ["2026-12-24T15:00:00Z", "2027-01-05 10:00"],
    ["2026-12-30T10:00:00Z", "2027-01-05 10:00"],
    ["2026-03-29T00:30:00Z", "2026-03-31 10:00"],
    ["2026-07-04T08:00:00Z", "closes 19:00"],
  ])("at %s: %s", (now, expected) => {
    const state = openState(place, new Date(now));
    expect(
      state.open
        ? `closes ${state.closes}`
        : `${state.next?.on} ${state.next?.at}`,
    ).toBe(expected);
  });

  test("reads the clock of the place", () => {
    const now = new Date("2026-07-04T08:00:00Z");
    const london = { ...HOURS, timeZone: "Europe/London" };
    expect(openState({ ...place, hours: london }, now)).toMatchObject({
      open: false,
      next: { at: "10:00", ahead: 0 },
    });
  });

  test("a place that never opens has no next opening", () => {
    const week = { ...HOURS.week, tue: [], wed: [], thu: [], fri: [], sat: [] };
    expect(
      openState(
        { hours: { ...HOURS, week }, exceptions: [] },
        new Date("2026-12-22T09:00:00Z"),
      ).open,
    ).toBe(false);
  });
});
