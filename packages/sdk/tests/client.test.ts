import { describe, expect, test } from "bun:test";

import { createRechop, messageOf } from "../src/index";

const STORE = "00000000-0000-7000-8000-0000000000d6";

const answering = (response: () => Response) =>
  createRechop({
    storeId: STORE,
    apiUrl: "http://api.test",
    fetch: Object.assign(async () => await Promise.resolve(response()), {
      preconnect: fetch.preconnect,
    }),
  });

describe("an answer that is not the API's", () => {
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
    expect(messageOf({ code: "PICKUP_TIME_GONE" }, "fr")).toBe(
      "Cette heure de retrait n’est plus possible. Choisissez-en une autre.",
    );
    expect(messageOf(undefined, "fr")).toBe(
      "Un problème est survenu. Réessayez dans un instant.",
    );
  });
});
