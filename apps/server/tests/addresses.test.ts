import { describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { LIMITS } from "@rechop/server/lib/rate-limit";
import { addressRouter } from "@rechop/server/modules/addresses";

import { testDb } from "./setup";
import { createSessionCookie } from "./utils/helper";
import {
  PLACES_OUTAGE,
  PLACES_UNREACHABLE,
  placesReads,
  placesSearches,
} from "./utils/places";

const { addresses } = treaty(addressRouter);

const signedIn = async () => ({
  headers: { cookie: await createSessionCookie(testDb, "customer") },
});

const typed = (input: string, country: "FR" | "GB" = "FR") => ({
  input,
  country,
  language: "fr",
  session: crypto.randomUUID(),
});

describe.concurrent("address suggestions", () => {
  test("suggests the addresses of one country, in the caller's language", async () => {
    const search = typed("12 rue mercière");

    const { data, response } = await addresses.suggestions.post(
      search,
      await signedIn(),
    );

    expect(data).toEqual([
      { id: "lyon-12", main: "12 Rue Mercière", secondary: "Lyon" },
      { id: "hamlet", main: "Le Bourg", secondary: "" },
    ]);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(
      placesSearches.find(
        ({ sessionToken }) => sessionToken === search.session,
      ),
    ).toMatchObject({
      input: "12 rue mercière",
      includedRegionCodes: ["FR"],
      languageCode: "fr",
    });
  });

  test("answers an empty list when nothing matches, Google is down or does not answer", async () => {
    const shopper = await signedIn();

    const [unknown, outage, unreachable] = await Promise.all([
      addresses.suggestions.post(typed("zzzz", "GB"), shopper),
      addresses.suggestions.post(typed(PLACES_OUTAGE), shopper),
      addresses.suggestions.post(typed(PLACES_UNREACHABLE), shopper),
    ]);

    expect(unknown.data).toEqual([]);
    expect(outage.data).toEqual([]);
    expect(unreachable.data).toEqual([]);
  });

  test("reads a suggestion in the session of its search", async () => {
    const shopper = await signedIn();
    const session = crypto.randomUUID();
    const read = async (placeId: string) =>
      await addresses.read.post({ placeId, language: "fr", session }, shopper);

    const [lyon, madrid, hamlet] = await Promise.all([
      read("lyon-12"),
      read("madrid-1"),
      read("hamlet"),
    ]);

    expect(lyon.data).toEqual({
      line1: "12 Rue Mercière",
      postalCode: "69002",
      city: "Lyon",
      region: "Auvergne-Rhône-Alpes",
    });
    expect(madrid.data).toMatchObject({ line1: "Calle Mayor 1", region: "" });
    expect(hamlet.data).toMatchObject({ line1: "", postalCode: "23000" });
    expect(
      placesReads.filter(
        ({ searchParams }) => searchParams.get("sessionToken") === session,
      ),
    ).toHaveLength(3);
  });

  test("keeps the number where the country writes it when Google shortens the street", async () => {
    const shopper = await signedIn();
    const read = async (placeId: string) =>
      await addresses.read.post(
        { placeId, language: "fr", session: crypto.randomUUID() },
        shopper,
      );

    const [paris, berlin] = await Promise.all([
      read("paris-12"),
      read("berlin-5"),
    ]);

    expect(paris.data).toMatchObject({ line1: "12 Rue des Martyrs" });
    expect(berlin.data).toMatchObject({ line1: "Hauptstraße 5" });
  });

  test("refuses a suggestion Google cannot read", async () => {
    const { error } = await addresses.read.post(
      { placeId: "gone", language: "fr", session: crypto.randomUUID() },
      await signedIn(),
    );

    expect(error?.status).toBe(503);
    expect(error?.value).toMatchObject({ code: "ADDRESS_UNAVAILABLE" });
  });

  test("never lets an id leave the places of Google", async () => {
    const { error } = await addresses.read.post(
      { placeId: "../keys", language: "fr", session: crypto.randomUUID() },
      await signedIn(),
    );

    expect(error?.status).toBe(422);
  });

  test("asks a visitor to sign in, without calling Google", async () => {
    const search = typed("12 rue mercière");

    const [suggested, read] = await Promise.all([
      addresses.suggestions.post(search),
      addresses.read.post({
        placeId: "lyon-12",
        language: "fr",
        session: search.session,
      }),
    ]);

    expect(suggested.error?.status).toBe(401);
    expect(read.error?.status).toBe(401);
    expect(
      placesSearches.some(
        ({ sessionToken }) => sessionToken === search.session,
      ),
    ).toBe(false);
    expect(
      placesReads.some(
        ({ searchParams }) =>
          searchParams.get("sessionToken") === search.session,
      ),
    ).toBe(false);
  });

  test("limits each person's searches and reads together", async () => {
    const [shopper, other] = await Promise.all([signedIn(), signedIn()]);
    const { max } = LIMITS["address:user"];
    const first = await addresses.suggestions.post(typed("12 rue"), shopper);
    expect(first.error).toBeNull();
    await Promise.all(
      Array.from(
        { length: max - 1 },
        async () => await addresses.suggestions.post(typed("12 rue"), shopper),
      ),
    );

    const [suggested, read, neighbour] = await Promise.all([
      addresses.suggestions.post(typed("12 rue"), shopper),
      addresses.read.post(
        { placeId: "lyon-12", language: "fr", session: crypto.randomUUID() },
        shopper,
      ),
      addresses.suggestions.post(typed("12 rue"), other),
    ]);

    expect(suggested.error?.status).toBe(429);
    expect(suggested.error?.value).toMatchObject({
      code: "ADDRESS_LIMIT_REACHED",
    });
    expect(read.error?.status).toBe(429);
    expect(neighbour.error).toBeNull();
  });
});
