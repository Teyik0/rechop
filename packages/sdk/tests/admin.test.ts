import { afterEach, describe, expect, test } from "bun:test";

import { createRechopAdmin, messageOf, rechopSignIn } from "../src/admin";
import { closeBrowser, openBrowser } from "./browser";

const REDIRECT_URI = "https://shop.example/admin/callback";

const answering = (...answers: (() => Response)[]) => {
  const sent: Request[] = [];
  const send = Object.assign(
    async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      sent.push(new Request(String(input), init));
      const answer = answers[Math.min(sent.length, answers.length) - 1];
      return await Promise.resolve(answer?.() ?? new Response());
    },
    { preconnect: fetch.preconnect },
  );
  return { send, sent };
};

const siteOn = (send: typeof fetch) =>
  rechopSignIn({
    clientId: "rco_id",
    clientSecret: "rca_secret",
    fetch: send,
    redirectUri: REDIRECT_URI,
    scopes: ["catalog:write"],
  });

const oauthError = (error: string, status = 400) =>
  Response.json({ error }, { status });

const granted = (token: string) =>
  Response.json({
    access_token: `access-${token}`,
    expires_in: 3600,
    refresh_token: `refresh-${token}`,
    scope: "openid offline_access catalog:write",
  });

const lost = () => {
  throw new TypeError("Failed to fetch");
};

describe("in a browser", () => {
  afterEach(closeBrowser);

  test("neither the sign-in nor the client starts", () => {
    openBrowser();
    expect(() => siteOn(fetch)).toThrow("runs on your server only");
    expect(() => createRechopAdmin({ accessToken: "token" })).toThrow(
      "runs on your server only",
    );
  });
});

describe("the sign-in", () => {
  test("asks Rechop for the site's scopes, with a new state and a hashed verifier each time", async () => {
    const signIn = siteOn(fetch);
    const [first, second] = await Promise.all([signIn.start(), signIn.start()]);
    const url = new URL(first.url);
    expect(`${url.origin}${url.pathname}`).toBe(
      "https://dashboard.rechop.app/api/auth/oauth2/authorize",
    );
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      client_id: "rco_id",
      code_challenge_method: "S256",
      redirect_uri: REDIRECT_URI,
      resource: "https://dashboard.rechop.app/api",
      response_type: "code",
      scope: "openid offline_access catalog:write",
      state: first.state,
    });
    expect(first.url).not.toContain(first.verifier);
    expect(second.state).not.toBe(first.state);
    expect(second.verifier).not.toBe(first.verifier);
  });

  test("sends the secret in a header alone, and only for a return it started", async () => {
    const { send, sent } = answering(() => granted("one"));
    const signIn = siteOn(send);
    const kept = { state: "state", verifier: "verifier" };
    const forged = await Promise.all([
      signIn.finish({ ...kept, url: "/admin/callback?code=c&state=other" }),
      signIn.finish({ ...kept, url: "/admin/callback?error=access_denied" }),
      signIn.finish({ state: "", url: "?code=c&state=", verifier: "v" }),
    ]);
    expect(forged.map(({ error }) => error?.code)).toEqual([
      "SIGN_IN_EXPIRED",
      "SIGN_IN_EXPIRED",
      "SIGN_IN_EXPIRED",
    ]);
    expect(sent).toHaveLength(0);

    const { data } = await signIn.finish({
      ...kept,
      url: "/admin/callback?code=c&state=state",
    });
    expect(data).toMatchObject({
      accessToken: "access-one",
      refreshToken: "refresh-one",
      scopes: ["catalog:write"],
    });
    const [request] = sent;
    expect(request?.url).toBe(
      "https://dashboard.rechop.app/api/auth/oauth2/token",
    );
    expect(request?.headers.get("authorization")).toBe(
      `Basic ${btoa("rco_id:rca_secret")}`,
    );
    const body = await request?.text();
    expect(body).not.toContain("rca_secret");
    expect(Object.fromEntries(new URLSearchParams(body))).toEqual({
      code: "c",
      code_verifier: "verifier",
      grant_type: "authorization_code",
      redirect_uri: REDIRECT_URI,
      resource: "https://dashboard.rechop.app/api",
    });
  });

  test("a return that carries text of its own never shows it", async () => {
    const { error } = await siteOn(fetch).finish({
      state: "state",
      url: "?state=state&error=<b>Call+us</b>&error_description=Call+us",
      verifier: "verifier",
    });
    expect(error?.code).toBe("SITE_NOT_ACCEPTED");
    expect(error?.detail).not.toContain("Call");
  });

  test("two requests of one server that refresh together send one call", async () => {
    const { send, sent } = answering(() => granted("one"));
    const signIn = siteOn(send);
    const [first, second] = await Promise.all([
      signIn.refresh("old"),
      signIn.refresh("old"),
    ]);
    expect(sent).toHaveLength(1);
    expect(second).toEqual(first);
    await signIn.refresh("old");
    expect(sent).toHaveLength(2);
  });

  test("the refresh that lost to its twin asks again and gets its answer", async () => {
    const { send, sent } = answering(
      () => oauthError("invalid_grant"),
      () => granted("twin"),
    );
    const { data } = await siteOn(send).refresh("old");
    expect(data?.refreshToken).toBe("refresh-twin");
    expect(sent).toHaveLength(2);
  });

  test("only an invalid grant ends a session: an outage, a limit or a wrong secret never does", async () => {
    const codeOf = async (answer: () => Response) =>
      (await siteOn(answering(answer).send).refresh("old")).error?.code;
    expect(await codeOf(() => oauthError("invalid_grant"))).toBe(
      "SIGN_IN_ENDED",
    );
    expect(await codeOf(() => oauthError("invalid_grant", 503))).toBe(
      "UNEXPECTED_ANSWER",
    );
    expect(await codeOf(() => new Response("<h1>Down</h1>"))).toBe(
      "UNEXPECTED_ANSWER",
    );
    expect(await codeOf(() => Response.json(null))).toBe("UNEXPECTED_ANSWER");
    expect(await codeOf(() => oauthError("slow_down", 429))).toBe(
      "TOO_MANY_REQUESTS",
    );
    expect(await codeOf(() => oauthError("invalid_client", 401))).toBe(
      "SITE_NOT_ACCEPTED",
    );
    expect(await codeOf(lost)).toBe("NETWORK_ERROR");
  });
});

describe("the client", () => {
  test("sends the member's token and the version read, and photos as a form", async () => {
    const { send, sent } = answering(() => Response.json({}));
    const admin = createRechopAdmin({ accessToken: "token", fetch: send });
    await admin.stores.update("store", 7, {
      gallery: { create: [{ file: new File(["x"], "a.png"), position: 0 }] },
    });
    await admin.products.update("dish", 3, { status: "DRAFT" });
    const [photo, dish] = sent;
    expect(photo?.url).toBe("https://dashboard.rechop.app/api/stores/store");
    expect(photo?.headers.get("content-type")).toStartWith(
      "multipart/form-data",
    );
    expect(photo?.headers.get("x-version")).toBe("7");
    expect(dish?.headers.get("content-type")).toBe("application/json");
    for (const { headers } of sent) {
      expect(headers.get("authorization")).toBe("Bearer token");
    }
  });

  test("never throws, and says when Rechop could not check the token", async () => {
    const errorOf = async (answer: () => Response) =>
      (
        await createRechopAdmin({
          accessToken: "token",
          fetch: answering(answer).send,
        }).products.count()
      ).error;
    const held = await errorOf(() =>
      Response.json(
        { status: 503, title: "Down", code: "SITE_SIGN_IN_UNAVAILABLE" },
        {
          status: 503,
          headers: { "content-type": "application/problem+json" },
        },
      ),
    );
    expect(held).toMatchObject({
      status: 503,
      code: "SITE_SIGN_IN_UNAVAILABLE",
    });
    expect(messageOf(held ?? undefined, "fr")).toBe(
      "Rechop n’a pas pu vérifier votre connexion. Réessayez dans un instant.",
    );
    expect(await errorOf(lost)).toMatchObject({ code: "NETWORK_ERROR" });
  });
});
