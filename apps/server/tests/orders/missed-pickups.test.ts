import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  setSystemTime,
  test,
} from "bun:test";

import { localNow } from "@rechop/server/modules/locations/opening-hours";

import { testDb } from "../setup";
import {
  expectDefined,
  expectNoDrift,
  mockStripe,
  mockUtapi,
} from "../utils/helper";
import {
  advance,
  edit,
  locations,
  openPickup,
  orders,
  parcelAt,
  readLocation,
} from "../utils/parcels";
import { hours, pickup } from "../utils/pickup-place";

await mockUtapi();

const { timeZone } = hours;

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

const MINUTE = 60_000;

const openFrom = (opens: string, closes: string) => {
  const open = [{ opens, closes }];
  return {
    hours: {
      timeZone,
      week: {
        ...hours.week,
        tue: open,
        wed: open,
        thu: open,
        fri: open,
        sat: open,
      },
    },
  };
};

const expecting = async () => {
  const shop = await openPickup(["near", "far"]);
  const pepper = await shop.stockAt({ near: 3, far: 3 });
  const order = await shop.collectPaid([{ variantId: pepper.id, quantity: 1 }]);
  const { pickupAt } = order;
  expectDefined(pickupAt);
  const at = localNow(timeZone, new Date(pickupAt));
  expect(at.time).toBe("18:45");
  return {
    ...shop,
    at,
    listed: {
      orderId: order.id,
      number: order.number,
      pickupAt: new Date(pickupAt),
      timeZone,
    },
    order,
    pepper,
  };
};

const missedOf = async ({ id }: { id: string }) =>
  (await readLocation(id)).missedPickups;

describe("The orders expected at a location that closes", () => {
  test.serial(
    "are told by the edit and by each read, until it opens again at their time",
    async () => {
      const { at, far, listed, near, order, collectPaid, pepper } =
        await expecting();
      const elsewhere = await collectPaid(
        [{ variantId: pepper.id, quantity: 1 }],
        far,
      );
      expect(await missedOf(near)).toEqual([]);

      const closed = await edit(near.id, {
        exceptions: {
          create: [
            { startsOn: at.date, endsOn: at.date, label: "Congés", ranges: [] },
          ],
        },
      });
      expect(closed.error).toBeNull();
      expect(closed.data?.missedPickups).toEqual([listed]);
      expect(await missedOf(near)).toEqual([listed]);
      const { data: all } = await locations.get();
      const missedIn = (id: string) =>
        all?.find((one) => one.id === id)?.missedPickups;
      expect(missedIn(near.id)).toEqual([listed]);
      expect(missedIn(far.id)).toEqual([]);
      const { data: kept } = await orders({ id: order.id }).get();
      expect(kept?.pickupAt).toEqual(order.pickupAt);

      const [exception] = closed.data?.exceptions ?? [];
      expectDefined(exception);
      const evening = await edit(near.id, {
        exceptions: {
          update: [
            { id: exception.id, ranges: [{ opens: "18:45", closes: "19:00" }] },
          ],
        },
      });
      expect(evening.data?.missedPickups).toEqual([]);
      const { data: other } = await orders({ id: elsewhere.id }).get();
      expect(other?.status).toBe("PAID");
    },
  );

  test.serial(
    "are only those whose time falls outside the new hours",
    async () => {
      const { listed, near } = await expecting();
      const holds = await edit(near.id, openFrom("18:45", "19:00"));
      expect(holds.data?.missedPickups).toEqual([]);
      const earlier = await edit(near.id, openFrom("10:00", "18:45"));
      expect(earlier.data?.missedPickups).toEqual([listed]);
    },
  );

  test.serial(
    "are all of them once pickup stops, less those not paid, collected or refunded",
    async () => {
      const { collect, collectPaid, listed, near, order, pepper } =
        await expecting();
      const one = [{ variantId: pepper.id, quantity: 1 }];
      const refunded = await collectPaid(one);
      await collect(one);
      const stopped = await edit(near.id, { hours: null, pickup: null });
      expect(stopped.error).toBeNull();
      expect(stopped.data?.missedPickups).toHaveLength(2);
      expect(stopped.data?.missedPickups).toContainEqual(listed);

      const refund = await orders({ id: refunded.id }).status.patch({
        status: "REFUNDED",
      });
      expect(refund.error).toBeNull();
      expect(await missedOf(near)).toEqual([listed]);

      const { id } = parcelAt(order, near);
      await advance(order, id, { status: "PREPARED" });
      expect(await missedOf(near)).toEqual([listed]);
      await advance(order, id, { status: "DELIVERED" });
      expect(await missedOf(near)).toEqual([]);
    },
  );

  test.serial("are no longer told once their time is past", async () => {
    const { listed, near } = await expecting();
    const { data } = await edit(near.id, { pickup: null });
    expect(data?.missedPickups).toEqual([listed]);
    setSystemTime(listed.pickupAt.getTime() + MINUTE);
    const { data: all } = await locations.get();
    setSystemTime();
    expect(all?.find(({ id }) => id === near.id)?.missedPickups).toEqual([]);
    const { data: back } = await edit(near.id, { pickup });
    expect(back?.missedPickups).toEqual([]);
  });
});
