import { describe, expect, test } from "bun:test";

import { createRechop, messageOf } from "../src/index";

const STORE = "00000000-0000-7000-8000-0000000000d6";
const ITEMS = {
  items: [{ variantId: "01a2b3da-0000-7000-8000-000000000001", quantity: 1 }],
};

const answering = (response: () => Response) =>
  createRechop({
    storeId: STORE,
    apiUrl: "http://api.test",
    fetch: Object.assign(async () => await Promise.resolve(response()), {
      preconnect: fetch.preconnect,
    }),
  });

describe("an answer of the API", () => {
  test("turns into Dates only the fields typed Date, never a text that looks like one", async () => {
    const rechop = answering(() =>
      Response.json({
        currency: "EUR",
        pickup: {
          id: "place",
          name: "2026-12-24",
          times: ["2026-12-29T11:00:00.000Z"],
          exceptions: [{ startsOn: "2026-12-24", endsOn: "2026-12-26" }],
        },
        pickupLocations: [{ times: ["2026-12-29T11:15:00.000Z"] }],
        lines: [],
      }),
    );
    const { data } = await rechop.quote(ITEMS, { locale: "fr" });
    expect(data?.pickup?.times[0]).toEqual(
      new Date("2026-12-29T11:00:00.000Z"),
    );
    expect(data?.pickupLocations[0]?.times[0]).toBeInstanceOf(Date);
    expect(data?.pickup?.name).toBe("2026-12-24");
    expect(data?.pickup?.exceptions[0]?.startsOn).toBe("2026-12-24");
  });

  test("gives a refusal as the error, with its own fields", async () => {
    const rechop = answering(() =>
      Response.json(
        {
          type: "PICKUP_TIME_GONE",
          code: "PICKUP_TIME_GONE",
          title: "Conflict",
          status: 409,
          times: ["2026-12-31T09:00:00.000Z"],
        },
        {
          status: 409,
          headers: { "content-type": "application/problem+json" },
        },
      ),
    );
    const { data, error } = await rechop.checkout(
      {
        termsId: "terms",
        returnUrl: "http://localhost/t",
        cancelUrl: "http://localhost/c",
        withdrawalUrl: "http://localhost/w",
      },
      { locale: "fr" },
    );
    expect(data).toBeNull();
    expect(
      error?.status === 409 &&
        error.code === "PICKUP_TIME_GONE" &&
        error.times[0],
    ).toEqual(new Date("2026-12-31T09:00:00.000Z"));
    expect(messageOf(error ?? undefined, "fr")).toBe(
      "Cette heure de retrait n’est plus possible. Choisissez-en une autre.",
    );
  });

  test("never throws: a page instead of a problem, a limit and a lost network all come back as errors", async () => {
    const page = await answering(
      () => new Response("<h1>Bad gateway</h1>", { status: 502 }),
    ).store();
    expect(page.error).toMatchObject({
      status: 502,
      code: "UNEXPECTED_ANSWER",
    });
    const limited = await answering(
      () => new Response("Slow down", { status: 429 }),
    ).store();
    expect(limited.error).toMatchObject({
      status: 429,
      code: "TOO_MANY_REQUESTS",
    });
    const lost = await answering(() => {
      throw new TypeError("Failed to fetch");
    }).products.count();
    expect(lost.error).toMatchObject({ status: 0, code: "NETWORK_ERROR" });
    expect(messageOf(lost.error ?? undefined, "en")).toBe(
      "The store cannot be reached. Check your connection, then try again.",
    );
  });
});

describe("a message", () => {
  test("is replaceable, and an unknown code shows the detail the API gave", () => {
    expect(
      messageOf({ code: "PRICE_CHANGED" }, "fr", {
        PRICE_CHANGED: "Le four a chauffé.",
      }),
    ).toBe("Le four a chauffé.");
    expect(
      messageOf({ code: "A_NEW_CODE", detail: "What changed" }, "de"),
    ).toBe("What changed");
    expect(messageOf(undefined, "fr")).toBe(
      "Un problème est survenu. Réessayez dans un instant.",
    );
  });
});
