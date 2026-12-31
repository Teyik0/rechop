import { afterAll, beforeAll, expect, test } from "bun:test";

import { apiUrl } from "@rechop/server/lib/env";
import { localNow } from "@rechop/server/modules/locations/opening-hours";
import { auth } from "@rechop/server/plugins/auth.plugin";

import {
  createRechopAdmin,
  rechopSignIn,
} from "../../../../packages/sdk/src/admin";
import { testDb } from "../setup";
import {
  createSessionCookie,
  expectDefined,
  expectNoDrift,
  mockStripe,
  mockUtapi,
} from "../utils/helper";
import { openPickup, readLocation } from "../utils/parcels";
import { hours } from "../utils/pickup-place";
import { comeBack, connect, REDIRECT_URI, served } from "../utils/sites";

await mockUtapi();

let stripe: Awaited<ReturnType<typeof mockStripe>>;

beforeAll(async () => {
  stripe = await mockStripe();
  await auth.api.signJWT({ body: { payload: { sub: "jwks" } } });
});

afterAll(async () => {
  stripe.restore();
  await expectNoDrift(testDb);
});

test("a back-office that closes a day is told the orders to collect then", async () => {
  const shop = await openPickup(["near", "far"]);
  const pepper = await shop.stockAt({ near: 3 });
  const order = await shop.collectPaid([{ variantId: pepper.id, quantity: 1 }]);
  expectDefined(order.pickupAt);
  const pickupAt = new Date(order.pickupAt);
  const { date } = localNow(hours.timeZone, pickupAt);

  const cookie = await createSessionCookie(testDb);
  const signIn = rechopSignIn({
    ...(await connect(cookie, ["hours:write"])),
    apiUrl,
    fetch: served,
    redirectUri: REDIRECT_URI,
    scopes: ["hours:write"],
  });
  const started = await signIn.start();
  const { data: tokens } = await signIn.finish({
    ...started,
    url: await comeBack(cookie, started.url),
  });
  expectDefined(tokens);
  const { locations } = createRechopAdmin({
    accessToken: tokens.accessToken,
    apiUrl,
    fetch: served,
  });

  const { version } = await readLocation(shop.near.id);
  const { data, error } = await locations.update(shop.near.id, version, {
    exceptions: { create: [{ startsOn: date, endsOn: date, ranges: [] }] },
  });
  expect(error).toBeNull();
  expect(data?.missedPickups).toEqual([
    {
      orderId: order.id,
      number: order.number,
      pickupAt,
      timeZone: hours.timeZone,
    },
  ]);
});
