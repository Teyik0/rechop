import { expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { LIMITS } from "@rechop/server/lib/rate-limit";
import { addressRouter } from "@rechop/server/modules/addresses";

import { rateLimitTable } from "../drizzle/schema";
import { testDb } from "./setup";
import { createSessionCookie } from "./utils/helper";
import { placesSearches } from "./utils/places";

const { addresses } = treaty(addressRouter);

test("stops calling Google once everyone together reached the limit of the day", async () => {
  const cookies = await Promise.all([
    createSessionCookie(testDb, "customer"),
    createSessionCookie(testDb, "customer"),
  ]);
  await testDb.db.insert(rateLimitTable).values({
    key: "address:platform:",
    count: LIMITS["address:platform"].max - 1,
    resetAt: new Date(Date.now() + 3_600_000),
  });
  const search = async (cookie = "") =>
    await addresses.suggestions.post(
      {
        input: "12 rue mercière",
        country: "FR",
        language: "fr",
        session: crypto.randomUUID(),
      },
      { headers: { cookie } },
    );

  const last = await search(cookies[0]);
  const refused = await search(cookies[1]);

  expect(last.error).toBeNull();
  expect(refused.error?.status).toBe(429);
  expect(refused.error?.value).toMatchObject({ code: "ADDRESS_LIMIT_REACHED" });
  expect(placesSearches).toHaveLength(1);
});
