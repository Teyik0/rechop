import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  setSystemTime,
  test,
} from "bun:test";

import {
  addDays,
  localNow,
} from "@rechop/server/modules/locations/opening-hours";
import { eq } from "drizzle-orm";

import { orderTable } from "../../drizzle/schema";
import { testDb } from "../setup";
import { sentEmails } from "../utils/auth-services";
import {
  expectDefined,
  expectNoDrift,
  LOCALE,
  mockStripe,
  mockUtapi,
  payOrder,
} from "../utils/helper";
import { edit, openShop, orders, readLocation } from "../utils/parcels";
import { hours, pickup, place } from "../utils/pickup-place";

await mockUtapi();

const query = { locale: LOCALE };
const { timeZone } = hours;

const open = [{ opens: "10:00", closes: "19:00" }];
const NIGHT = [{ opens: "22:00", closes: "24:00" }];
const EARLY = [{ opens: "00:00", closes: "04:00" }];

let stripe: Awaited<ReturnType<typeof mockStripe>>;

beforeAll(async () => {
  stripe = await mockStripe();
});

afterEach(() => {
  setSystemTime();
});

afterAll(async () => {
  stripe.restore();
  await expectNoDrift(testDb);
});

type Edit = Parameters<typeof edit>[1];

const openAt = async (edits: Edit) => {
  const shop = await openShop();
  const { error } = await edit(shop.near.id, {
    address: place,
    hours,
    pickup,
    ...edits,
  });
  expect(error).toBeNull();
  const pepper = await shop.stockAt({ near: 5 });
  const timesAt = async (now: string) => {
    setSystemTime(new Date(now));
    const { data, error: refused } = await shop.customer.cart.quote.post(
      { items: [{ variantId: pepper.id, quantity: 1 }] },
      { query: { ...query, delivery: "PICKUP", locationId: shop.near.id } },
    );
    setSystemTime();
    expect(refused).toBeNull();
    const times = data?.pickup?.times;
    expectDefined(times);
    return {
      blockedBy: data?.blockedBy,
      first: times[0]?.toISOString(),
      last: times.at(-1)?.toISOString(),
      times,
    };
  };
  return { ...shop, pepper, timesAt };
};

const ready = (readyMinutes: number) => ({ ...pickup, readyMinutes });
const closedOn = (startsOn: string, endsOn: string) => ({
  exceptions: { create: [{ startsOn, endsOn, label: null, ranges: [] }] },
});

describe("The times when an order can be collected", () => {
  test.serial(
    "follow the opening hours, every quarter of the first day possible",
    async () => {
      const { timesAt } = await openAt({ pickup: ready(20) });
      const tuesday = await timesAt("2027-06-15T12:07:00+02:00");
      expect(tuesday).toMatchObject({
        blockedBy: null,
        first: "2027-06-15T10:30:00.000Z",
        last: "2027-06-15T16:45:00.000Z",
      });
      expect(tuesday.times).toHaveLength(26);
      expect(await timesAt("2027-06-15T07:00:00+02:00")).toMatchObject({
        first: "2027-06-15T08:30:00.000Z",
      });
    },
  );

  test.serial(
    "wait for the next opening once it is too late to prepare, or closed",
    async () => {
      const { timesAt } = await openAt({ pickup: ready(20) });
      const wednesday = { first: "2027-06-16T08:30:00.000Z" };
      expect(await timesAt("2027-06-15T18:50:00+02:00")).toMatchObject(
        wednesday,
      );
      expect(await timesAt("2027-06-15T23:00:00+02:00")).toMatchObject(
        wednesday,
      );
      expect(await timesAt("2027-06-13T12:00:00+02:00")).toMatchObject({
        first: "2027-06-15T08:30:00.000Z",
      });
    },
  );

  test.serial(
    "skip a special closure, and leave none while closed for the week to come",
    async () => {
      const { timesAt } = await openAt({
        pickup: ready(20),
        ...closedOn("2027-08-03", "2027-08-20"),
      });
      expect(await timesAt("2027-07-31T12:00:00+02:00")).toMatchObject({
        first: "2027-07-31T10:30:00.000Z",
      });
      const shut = await timesAt("2027-08-03T12:00:00+02:00");
      expect(shut.times).toEqual([]);
      expect(shut.blockedBy).toEqual(expect.any(String));
      const closing = await timesAt("2027-07-31T18:50:00+02:00");
      expect(closing.times).toEqual([]);
      expect(await timesAt("2027-08-18T12:00:00+02:00")).toMatchObject({
        blockedBy: null,
        first: "2027-08-21T08:30:00.000Z",
      });
    },
  );

  test.serial(
    "keep the hour of the clock on the wall when it changes",
    async () => {
      const { timesAt } = await openAt({
        hours: { timeZone, week: { ...hours.week, sun: open } },
        pickup: ready(20),
      });
      expect(await timesAt("2027-03-27T20:00:00+01:00")).toMatchObject({
        first: "2027-03-28T08:30:00.000Z",
        last: "2027-03-28T16:45:00.000Z",
      });
      expect(await timesAt("2027-10-30T20:00:00+02:00")).toMatchObject({
        first: "2027-10-31T09:30:00.000Z",
        last: "2027-10-31T17:45:00.000Z",
      });
    },
  );

  test.serial(
    "count real minutes through the night the clock changes",
    async () => {
      const { timesAt } = await openAt({
        hours: { timeZone, week: { ...hours.week, sat: NIGHT, sun: EARLY } },
        pickup: ready(240),
      });
      expect(await timesAt("2027-10-31T00:00:00+02:00")).toMatchObject({
        first: "2027-10-31T02:00:00.000Z",
      });
      expect(await timesAt("2027-03-27T22:00:00+01:00")).toMatchObject({
        first: "2027-03-28T01:00:00.000Z",
      });
    },
  );

  test.serial(
    "never come earlier for a longer delay, which goes on past closing",
    async () => {
      const { near, timesAt } = await openAt({ pickup: ready(60) });
      const noon = async (hoursLong: number) => {
        const { error } = await edit(near.id, {
          pickup: ready(hoursLong * 60),
        });
        expect(error).toBeNull();
        return (await timesAt("2027-06-15T12:00:00+02:00")).first;
      };
      const wednesday = "2027-06-16T10:00:00.000Z";
      expect(await noon(6)).toBe("2027-06-15T16:00:00.000Z");
      expect(await noon(8)).toBe(wednesday);
      expect(await noon(9)).toBe(wednesday);
      expect(await noon(12)).toBe(wednesday);
      expect(await noon(24)).toBe(wednesday);
    },
  );

  test.serial(
    "never come earlier for a longer delay, even in a short opening",
    async () => {
      const { near, timesAt } = await openAt({
        hours: {
          timeZone,
          week: {
            ...hours.week,
            tue: [{ opens: "10:00", closes: "13:00" }],
            wed: [{ opens: "10:00", closes: "11:00" }],
          },
        },
        pickup: ready(20),
      });
      const tuesday = "2027-06-15T12:50:00+02:00";
      const after = async (minutes: number) => {
        const { error } = await edit(near.id, { pickup: ready(minutes) });
        expect(error).toBeNull();
        return (await timesAt(tuesday)).first;
      };
      expect(await after(15)).toBe("2027-06-16T08:15:00.000Z");
      expect(await after(30)).toBe("2027-06-16T08:30:00.000Z");
      expect(await after(60)).toBe("2027-06-16T08:45:00.000Z");
      expect(await after(120)).toBe("2027-06-16T08:45:00.000Z");
    },
  );

  test.serial(
    "never offer the same hour twice on the night the clock goes back",
    async () => {
      const { timesAt } = await openAt({
        hours: { timeZone, week: { ...hours.week, sat: NIGHT, sun: EARLY } },
        pickup: ready(20),
      });
      const { times } = await timesAt("2027-10-31T00:30:00+02:00");
      const said = times.map((at) => localNow(timeZone, at).time);
      expect(said).toHaveLength(12);
      expect(new Set(said).size).toBe(12);
      expect(said).toContain("02:30");
    },
  );

  test.serial(
    "wait for the week after when the only opening is too short to prepare",
    async () => {
      const { week } = hours;
      const { timesAt } = await openAt({
        hours: {
          timeZone,
          week: {
            ...week,
            tue: [],
            wed: [],
            thu: [],
            fri: [],
            sat: [{ opens: "09:00", closes: "11:00" }],
          },
        },
        pickup: ready(120),
      });
      expect(await timesAt("2027-06-16T12:00:00+02:00")).toMatchObject({
        blockedBy: null,
        first: "2027-06-26T08:45:00.000Z",
        last: "2027-06-26T08:45:00.000Z",
      });
    },
  );

  test.serial("count days from the order", async () => {
    const days = await openAt({ pickup: ready(2 * 1440) });
    expect(await days.timesAt("2027-06-15T12:07:00+02:00")).toMatchObject({
      first: "2027-06-17T10:15:00.000Z",
    });
    expect(await days.timesAt("2027-06-18T12:07:00+02:00")).toMatchObject({
      first: "2027-06-22T08:00:00.000Z",
    });
  });
});

const weekday = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay();
const today = localNow(timeZone, new Date()).date;
const openDay = [1, 2, 3, 4, 5, 6]
  .map((ahead) => addDays(today, ahead))
  .find((date) => [2, 3, 4].includes(weekday(date)));
expectDefined(openDay);
const wall = (date: string, time: string) =>
  Temporal.PlainDateTime.from(`${date}T${time}`)
    .toZonedDateTime(timeZone)
    .toInstant()
    .toString();

const orderFor = async (
  time: string,
  edits: Edit = {},
  { day = openDay, ordered = "12:00" } = {},
) => {
  const shop = await openAt({ pickup: ready(20), ...edits });
  setSystemTime(new Date(wall(openDay, ordered)));
  const at = new Date(wall(day, time));
  const { data, error } = await shop.customer.order({
    items: [{ variantId: shop.pepper.id, quantity: 1 }],
    delivery: { method: "PICKUP", locationId: shop.near.id, at },
  });
  expect(error).toBeNull();
  expectDefined(data);
  expect(data.order.pickupAt).toEqual(at);
  const paidAt = async (paid: string) => {
    setSystemTime(new Date(paid));
    await payOrder(data.order);
    const { data: order } = await orders({ id: data.order.id }).get();
    expectDefined(order);
    const { data: back } = await shop.customer.checkout.return.post({
      sessionId: order.stripeSessionId,
    });
    setSystemTime();
    expect(back).toMatchObject({
      status: "PAID",
      deliveryMethod: "PICKUP",
      pickupAt: order.pickupAt,
      timeZone,
    });
    const email = sentEmails.find(({ key }) =>
      key?.endsWith(`/order-confirmed/${data.order.id}`),
    );
    return { html: email?.html, pickupAt: order.pickupAt?.toISOString() };
  };
  return { ...shop, paidAt };
};

const iso = (date: string, time: string) =>
  new Date(wall(date, time)).toISOString();

describe("The time of an order once it is paid", () => {
  test.serial(
    "stays the one chosen, also when the payment took a few minutes",
    async () => {
      const { paidAt } = await orderFor("12:30");
      const { html, pickupAt } = await paidAt(wall(openDay, "12:12"));
      expect(pickupAt).toBe(iso(openDay, "12:30"));
      expect(html).toContain("12:30");
    },
  );

  test.serial(
    "moves to the next one possible when it is paid too late, and the email gives it",
    async () => {
      const { paidAt } = await orderFor("12:30");
      const { html, pickupAt } = await paidAt(wall(openDay, "12:31"));
      expect(pickupAt).toBe(iso(openDay, "13:00"));
      expect(html).toContain("13:00");
      expect(html).not.toContain("12:30");
    },
  );

  test.serial("moves to the next day once the place closed", async () => {
    const { paidAt } = await orderFor("18:45");
    const { pickupAt } = await paidAt(wall(openDay, "18:58"));
    expect(pickupAt).toBe(iso(addDays(openDay, 1), "10:30"));
  });

  test.serial("moves after a closure added since the order", async () => {
    const { near, paidAt } = await orderFor("18:45");
    setSystemTime();
    const { error } = await edit(near.id, closedOn(openDay, openDay));
    expect(error).toBeNull();
    const { pickupAt } = await paidAt(wall(openDay, "12:05"));
    expect(pickupAt).toBe(iso(addDays(openDay, 1), "10:30"));
    expect((await readLocation(near.id)).exceptions).toHaveLength(1);
  });

  test.serial(
    "moves after a closure longer than the week shown to customers",
    async () => {
      const { near, paidAt } = await orderFor("18:45");
      setSystemTime();
      const last = addDays(openDay, 13);
      const { error } = await edit(near.id, closedOn(openDay, last));
      expect(error).toBeNull();
      const { pickupAt } = await paidAt(wall(openDay, "12:05"));
      expect(pickupAt).toBe(iso(addDays(openDay, 14), "10:30"));
    },
  );

  test.serial(
    "stays the one chosen when the location takes longer since, or stops its pickup",
    async () => {
      const slower = await orderFor("12:30");
      setSystemTime();
      const raised = await edit(slower.near.id, { pickup: ready(60) });
      expect(raised.error).toBeNull();
      const kept = await slower.paidAt(wall(openDay, "12:06"));
      expect(kept.pickupAt).toBe(iso(openDay, "12:30"));
      const stopped = await orderFor("12:30");
      setSystemTime();
      const { error } = await edit(stopped.near.id, { pickup: null });
      expect(error).toBeNull();
      const still = await stopped.paidAt(wall(openDay, "12:06"));
      expect(still.pickupAt).toBe(iso(openDay, "12:30"));
    },
  );

  test.serial(
    "stays the one chosen when a delay of a day is paid half an hour later",
    async () => {
      const day = addDays(openDay, 1);
      const { paidAt } = await orderFor(
        "12:00",
        { pickup: ready(1440) },
        { day },
      );
      const { pickupAt } = await paidAt(wall(openDay, "12:30"));
      expect(pickupAt).toBe(iso(day, "12:00"));
    },
  );

  test.serial("moves once it is past, even by a few minutes", async () => {
    const { paidAt } = await orderFor(
      "12:30",
      { pickup: ready(5) },
      { ordered: "12:20" },
    );
    const { pickupAt } = await paidAt(wall(openDay, "12:36"));
    expect(pickupAt).toBe(iso(openDay, "12:45"));
  });

  test.serial(
    "stays the one chosen when a delay of a day becomes shorter",
    async () => {
      const day = addDays(openDay, 1);
      const { near, paidAt } = await orderFor(
        "10:00",
        { pickup: ready(1440) },
        { day, ordered: "09:00" },
      );
      setSystemTime();
      const { error } = await edit(near.id, { pickup: ready(120) });
      expect(error).toBeNull();
      const { pickupAt } = await paidAt(wall(openDay, "09:05"));
      expect(pickupAt).toBe(iso(day, "10:00"));
    },
  );

  test.serial(
    "moves when it is past or closed, also once the location stopped its pickup",
    async () => {
      const late = await orderFor("12:30");
      setSystemTime();
      const stopped = await edit(late.near.id, { pickup: null });
      expect(stopped.error).toBeNull();
      const { pickupAt } = await late.paidAt(wall(openDay, "13:30"));
      expect(pickupAt).toBe(iso(openDay, "14:00"));
      const shut = await orderFor("18:45");
      setSystemTime();
      const { error } = await edit(shut.near.id, {
        pickup: null,
        ...closedOn(openDay, openDay),
      });
      expect(error).toBeNull();
      const next = await shut.paidAt(wall(openDay, "12:05"));
      expect(next.pickupAt).toBe(iso(addDays(openDay, 1), "10:30"));
    },
  );

  test.serial(
    "lists the most urgent first, an order to ship due two days after its payment",
    async () => {
      const {
        customer,
        near,
        pepper,
        place: ship,
        store,
      } = await openAt({
        pickup: ready(20),
      });
      setSystemTime(new Date(wall(openDay, "12:00")));
      const collect = async (time: string) => {
        const at = new Date(wall(openDay, time));
        const { data, error } = await customer.order({
          items: [{ variantId: pepper.id, quantity: 1 }],
          delivery: { method: "PICKUP", locationId: near.id, at },
        });
        expect(error).toBeNull();
        expectDefined(data);
        await payOrder(data.order);
        return data.order.id;
      };
      const lateId = await collect("18:45");
      const shipped = await ship([{ variantId: pepper.id, quantity: 1 }]);
      const soonId = await collect("14:00");
      const paid = (at: Date) =>
        testDb.db
          .update(orderTable)
          .set({ paidAt: at })
          .where(eq(orderTable.id, shipped.id));
      const late = async () => {
        const { data } = await orders.facets.get({
          query: { storeId: store.id },
        });
        return data?.lateToPrepare;
      };
      const twoDaysBefore = addDays(openDay, -2);
      await paid(new Date(wall(twoDaysBefore, "16:00")));
      const listed = async (sortDir: "asc" | "desc") => {
        const { data } = await orders.get({
          query: { storeId: store.id, sortBy: "due", sortDir },
        });
        return data?.map(({ id }) => id);
      };
      expect(await listed("asc")).toEqual([soonId, shipped.id, lateId]);
      expect(await listed("desc")).toEqual([lateId, shipped.id, soonId]);
      expect(await late()).toBe(0);
      await paid(new Date(wall(addDays(today, -3), "12:00")));
      expect(await late()).toBe(1);
    },
  );
});
