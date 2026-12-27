import { env, publicApiUrl } from "@rechop/server/lib/env";
import { admitUse } from "@rechop/server/lib/rate-limit";
import { google } from "better-auth/social-providers";
import { log } from "evlog";

import type { languageCode } from "../../locales/model";
import type { GoogleFailure } from "../constants";
import {
  GOOGLE_CALLBACK_PATH,
  GOOGLE_COOKIE,
  GOOGLE_COOKIES_KEPT,
  GOOGLE_ISSUERS,
  GOOGLE_MAIL,
  GOOGLE_RETURN_MARK,
  GOOGLE_RETURN_SECONDS,
  GOOGLE_START_PATH,
  GOOGLE_START_SECONDS,
  GOOGLE_STATE_SECONDS,
  MAX_EMAIL_LENGTH,
  MAX_NAME_LENGTH,
} from "../constants";
import { newSecret, sameText, seal, sha256, unseal } from "./secrets";

export interface Asked {
  challenge: string;
  locale: languageCode;
  origin: string;
  storeId: string;
}

interface Attempt extends Asked {
  state: string;
  verifier: string;
}

export interface GoogleAccount {
  email: string;
  name?: string;
  proven: boolean;
  subject: string;
}

export type Outcome = { account: GoogleAccount } | { failed: GoogleFailure };

export interface Returned extends Asked {
  id: string;
  outcome: Outcome;
}

const redirectURI = new URL(GOOGLE_CALLBACK_PATH, publicApiUrl).href;
const SECURE = redirectURI.startsWith("https:");
const COOKIE = `${SECURE ? "__Host-" : ""}${GOOGLE_COOKIE}`;

const provider = () =>
  env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
    ? google({
        clientId: env.GOOGLE_CLIENT_ID,
        clientSecret: env.GOOGLE_CLIENT_SECRET,
        includeGrantedScopes: false,
        prompt: "select_account",
      })
    : undefined;

export const googleOffered = () => provider() !== undefined;

export async function startUrl(asked: Asked) {
  const url = new URL(GOOGLE_START_PATH, publicApiUrl);
  url.searchParams.set(
    "attempt",
    await seal("google-start", asked, GOOGLE_START_SECONDS),
  );
  return url.href;
}

export const askedBy = (attempt: string | undefined) =>
  attempt ? unseal<Asked>("google-start", attempt) : undefined;

const cookieOf = (state: string) => `${COOKIE}${sha256(state).slice(0, 16)}`;

const cookie = (name: string, value: string, seconds: number) =>
  [
    `${name}=${value}`,
    `Max-Age=${seconds}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    ...(SECURE ? ["Secure"] : []),
  ].join("; ");

const attemptsIn = (sent: string | null) =>
  [...new Bun.CookieMap(sent ?? "").keys()].filter((name) =>
    name.startsWith(COOKIE),
  );

export async function leaveFor({
  asked,
  sent,
}: {
  asked: Asked;
  sent: string | null;
}) {
  const offered = provider();
  if (!offered) {
    return;
  }
  const state = newSecret();
  const verifier = newSecret();
  const attempt: Attempt = { ...asked, state, verifier };
  const location = await offered.createAuthorizationURL({
    state,
    codeVerifier: verifier,
    redirectURI,
  });
  const earlier = attemptsIn(sent);
  return {
    location: location.href,
    cookies: [
      ...(earlier.length >= GOOGLE_COOKIES_KEPT
        ? earlier.map((name) => cookie(name, "", 0))
        : []),
      cookie(
        cookieOf(state),
        await seal("google-state", attempt, GOOGLE_STATE_SECONDS),
        GOOGLE_STATE_SECONDS,
      ),
    ],
  };
}

export async function attemptOf(
  state: string | undefined,
  sent: string | null,
) {
  if (!state) {
    return { cleared: [] };
  }
  const name = cookieOf(state);
  const sealed = new Bun.CookieMap(sent ?? "").get(name);
  const attempt = sealed
    ? await unseal<Attempt>("google-state", sealed)
    : undefined;
  return {
    attempt: attempt && sameText(attempt.state, state) ? attempt : undefined,
    cleared: sealed ? [cookie(name, "", 0)] : [],
  };
}

const namedBy = (name: unknown) => {
  const trimmed =
    typeof name === "string" ? name.trim().slice(0, MAX_NAME_LENGTH) : "";
  return trimmed || undefined;
};

type Claim =
  "aud" | "email" | "email_verified" | "exp" | "hd" | "iss" | "name" | "sub";

function accountIn(claims: Partial<Record<Claim, unknown>>): Outcome {
  const { aud, email, email_verified: verified, exp, hd, iss, sub } = claims;
  const issued =
    typeof iss === "string" &&
    GOOGLE_ISSUERS.has(iss) &&
    aud === env.GOOGLE_CLIENT_ID &&
    typeof exp === "number" &&
    exp * 1000 > Date.now();
  if (!(issued && typeof sub === "string" && sub)) {
    return { failed: "unavailable" };
  }
  if (
    !(typeof email === "string" && email.length <= MAX_EMAIL_LENGTH) ||
    verified !== true
  ) {
    return { failed: "unverified" };
  }
  const address = email.toLowerCase();
  const domain = address.slice(address.lastIndexOf("@") + 1);
  return {
    account: {
      subject: sub,
      email: address,
      name: namedBy(claims.name),
      proven:
        GOOGLE_MAIL.has(domain) ||
        (typeof hd === "string" && hd.toLowerCase() === domain),
    },
  };
}

async function readAt(
  { state, verifier }: Attempt,
  code: string,
): Promise<Outcome> {
  const offered = provider();
  if (!offered) {
    return { failed: "unavailable" };
  }
  const { over } = await admitUse("account-google:state", sha256(state));
  if (over) {
    return { failed: "expired" };
  }
  try {
    const tokens = await offered.validateAuthorizationCode({
      code,
      codeVerifier: verifier,
      redirectURI,
    });
    const read = tokens && (await offered.getUserInfo(tokens));
    return read ? accountIn(read.data) : { failed: "unavailable" };
  } catch (error) {
    log.warn({ message: "Google did not sign a customer in", error });
    return { failed: "unavailable" };
  }
}

export async function returnTo(
  attempt: Attempt,
  { code, error }: { code?: string; error?: string },
) {
  const cancelled: Outcome = {
    failed: error === "access_denied" ? "cancelled" : "unavailable",
  };
  const outcome = code && !error ? await readAt(attempt, code) : cancelled;
  const { challenge, locale, origin, storeId } = attempt;
  const returned: Returned = {
    id: newSecret(),
    challenge,
    locale,
    origin,
    storeId,
    outcome,
  };
  const pass = await seal("google-return", returned, GOOGLE_RETURN_SECONDS);
  return `${origin}/#${GOOGLE_RETURN_MARK}=${pass}`;
}

export async function returnedWith({
  code,
  origin,
  storeId,
  verifier,
}: {
  code: string;
  origin: string;
  storeId: string;
  verifier: string;
}) {
  const returned = await unseal<Returned>("google-return", code);
  return returned &&
    returned.storeId === storeId &&
    returned.origin === origin &&
    sameText(returned.challenge, sha256(verifier))
    ? returned
    : undefined;
}

const PAGE = `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Connexion impossible</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:32rem;margin:15vh auto;padding:0 1.5rem;color:#15211f}h1{font-size:1.4rem}p{margin:.75rem 0}</style>
</head>
<body>
<h1>Connexion impossible</h1>
<p>Cette connexion avec Google n'est plus valable. Retournez sur le site de la boutique et réessayez.</p>
<p lang="en">This sign-in with Google is no longer valid. Go back to the store's website and try again.</p>
</body>
</html>`;

const NEVER_KEPT = {
  "cache-control": "no-store",
  "referrer-policy": "no-referrer",
};

export const refusalPage = (cookies: string[] = [], status = 400) => {
  const headers = new Headers({
    ...NEVER_KEPT,
    "content-security-policy":
      "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
    "content-type": "text/html; charset=utf-8",
  });
  for (const cleared of cookies) {
    headers.append("set-cookie", cleared);
  }
  return new Response(PAGE, { status, headers });
};

export const leaving = (location: string, cookies: string[]) => {
  const headers = new Headers({ ...NEVER_KEPT, location });
  for (const set of cookies) {
    headers.append("set-cookie", set);
  }
  return new Response(null, { status: 303, headers });
};
