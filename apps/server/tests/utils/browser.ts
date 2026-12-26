import { expect } from "bun:test";

import { PUBLIC_ORIGIN_HEADER } from "@rechop/server/client";
import { env } from "@rechop/server/lib/env";
import { authHandler } from "@rechop/server/plugins/auth.plugin";

import { googleCode } from "./auth-services";
import { randomLowerString } from "./helper";

const EXPIRED = /;\s*max-age=0/iu;
const PROXIED_CALLBACK = "/oauth-proxy";

let caller = 0;
const newCallerAddress = () => {
  caller += 1;
  return `198.20.${Math.floor(caller / 250)}.${(caller % 250) + 1}`;
};

export const browserOn = (origin: string | undefined) => {
  const jar = new Map<string, string>();
  const cookie = () => [...jar.values()].join("; ");
  const send = async (url: string, body?: object) => {
    const headers = new Headers({
      cookie: cookie(),
      origin: origin ?? env.BETTER_AUTH_URL,
      "content-type": "application/json",
      "cf-connecting-ip": newCallerAddress(),
    });
    if (origin) {
      headers.set(PUBLIC_ORIGIN_HEADER, new URL(url).origin);
    }
    const response = await authHandler(
      new Request(url, {
        body: body && JSON.stringify(body),
        headers,
        method: body ? "POST" : "GET",
        redirect: "manual",
      }),
    );
    for (const set of response.headers.getSetCookie()) {
      const [pair = ""] = set.split(";");
      const name = pair.slice(0, pair.indexOf("="));
      if (EXPIRED.test(set)) {
        jar.delete(name);
      } else {
        jar.set(name, pair);
      }
    }
    return response;
  };
  const post = (path: string, body: object) =>
    send(`${origin ?? env.BETTER_AUTH_URL}/api/auth${path}`, body);
  return { cookie, post, send };
};

export const locationOf = (response: Response) => {
  expect(response.status).toBe(302);
  return String(response.headers.get("location"));
};

export const comeBackFromGoogle = async (
  browser: ReturnType<typeof browserOn>,
  {
    callbackURL,
    email,
    oauthQuery,
    sub = randomLowerString(20),
  }: { callbackURL: string; email: string; oauthQuery?: string; sub?: string },
) => {
  const started = await browser.post("/sign-in/social", {
    provider: "google",
    callbackURL,
    oauth_query: oauthQuery,
  });
  const consent = new URL(((await started.json()) as { url: string }).url);
  const callback = new URL(String(consent.searchParams.get("redirect_uri")));
  callback.searchParams.set(
    "code",
    googleCode({ email, email_verified: true, name: "Noé Castel", sub }),
  );
  callback.searchParams.set("state", String(consent.searchParams.get("state")));
  const returned = locationOf(await browser.send(callback.href));
  const proxied = returned.includes(PROXIED_CALLBACK);
  return {
    landed: proxied ? locationOf(await browser.send(returned)) : returned,
    proxied,
  };
};
