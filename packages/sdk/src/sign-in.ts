import type { Unreached } from "./answer";
import { unexpected, unreachable } from "./answer";
import { refuseBrowser } from "./server-only";

export type SiteScope =
  "catalog:read" | "catalog:write" | "gallery:write" | "hours:write";

export type SignInCode =
  | "SIGN_IN_CANCELLED"
  | "SIGN_IN_ENDED"
  | "SIGN_IN_EXPIRED"
  | "SITE_NOT_ACCEPTED"
  | "TWO_FACTOR_SETUP_REQUIRED";

export interface SignInRefusal {
  code: SignInCode;
  detail: string;
  status: number;
  title: string;
}

export type SignInAnswer<Data> =
  | { data: Data; error: null }
  | { data: null; error: SignInRefusal | Unreached };

export interface SignInOptions {
  apiUrl?: string;
  clientId: string;
  clientSecret: string;
  fetch?: typeof fetch;
  redirectUri: string;
  scopes: readonly SiteScope[];
}

export interface StartedSignIn {
  state: string;
  url: string;
  verifier: string;
}

export interface SignInReturn {
  state: string | null | undefined;
  url: string | URL;
  verifier: string | null | undefined;
}

export interface Tokens {
  accessToken: string;
  expiresAt: number;
  refreshToken: string;
  scopes: SiteScope[];
}

export interface RechopSignIn {
  finish: (returned: SignInReturn) => Promise<SignInAnswer<Tokens>>;
  refresh: (refreshToken: string) => Promise<SignInAnswer<Tokens>>;
  start: () => Promise<StartedSignIn>;
}

export const ADMIN_API_URL = "https://dashboard.rechop.app/api";

const SCOPES: readonly SiteScope[] = [
  "catalog:read",
  "catalog:write",
  "gallery:write",
  "hours:write",
];
const RANDOM_BYTES = 32;
const SECOND = 1000;
const SERVER_ERROR = 500;
const RATE_LIMITED = 429;
const TWIN_REFRESH_DELAYS = [200, 800];
const TRAILING_SLASHES = /\/+$/u;

const REFUSALS: Record<SignInCode, Omit<SignInRefusal, "code">> = {
  SIGN_IN_CANCELLED: {
    status: 403,
    title: "Sign-in cancelled",
    detail: "The member did not authorize this site.",
  },
  SIGN_IN_ENDED: {
    status: 401,
    title: "Sign-in ended",
    detail:
      "This member no longer opens this site, or did not come back for 30 days: send them to sign in again.",
  },
  SIGN_IN_EXPIRED: {
    status: 400,
    title: "Sign-in expired",
    detail:
      "This return is not the one of a sign-in this browser started, or its code was used or is too old: start again.",
  },
  SITE_NOT_ACCEPTED: {
    status: 400,
    title: "Site not accepted",
    detail:
      "Rechop refused this site itself, not the member: check its client id, secret, return address and scopes.",
  },
  TWO_FACTOR_SETUP_REQUIRED: {
    status: 403,
    title: "Two-factor required",
    detail:
      "The member turned two-factor off in their Rechop account: signing in again changes nothing until it is on.",
  },
};

const refused = (code: SignInCode, reason = "") => ({
  data: null,
  error: {
    ...REFUSALS[code],
    code,
    detail: `${REFUSALS[code].detail}${reason && ` (${reason})`}`,
  },
});

const base64url = (bytes: Uint8Array) =>
  btoa(String.fromCodePoint(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");

const random = () =>
  base64url(crypto.getRandomValues(new Uint8Array(RANDOM_BYTES)));

const challengeOf = async (verifier: string) =>
  base64url(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)),
    ),
  );

const pause = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

interface TokenAnswer {
  access_token?: unknown;
  code?: unknown;
  error?: unknown;
  expires_in?: unknown;
  refresh_token?: unknown;
  scope?: unknown;
}

const OAUTH_ERROR = /^[a-z_]{1,40}$/u;
const errorOf = (value: unknown) =>
  typeof value === "string" && OAUTH_ERROR.test(value) ? value : "";

const tokensOf = (answer: TokenAnswer): Tokens | null => {
  const {
    access_token: accessToken,
    expires_in: seconds,
    refresh_token: refreshToken,
    scope,
  } = answer;
  if (
    typeof accessToken !== "string" ||
    typeof refreshToken !== "string" ||
    typeof seconds !== "number"
  ) {
    return null;
  }
  const granted = String(scope ?? "").split(" ");
  return {
    accessToken,
    refreshToken,
    expiresAt: Date.now() + seconds * SECOND,
    scopes: SCOPES.filter((name) => granted.includes(name)),
  };
};

export const rechopSignIn = ({
  apiUrl = ADMIN_API_URL,
  clientId,
  clientSecret,
  fetch: send = fetch,
  redirectUri,
  scopes,
}: SignInOptions): RechopSignIn => {
  refuseBrowser("rechopSignIn");
  const resource = apiUrl.replace(TRAILING_SLASHES, "");
  const oauth = `${resource}/auth/oauth2`;

  const requestTokens = async (
    grant: Record<string, string>,
    ended: SignInCode,
  ): Promise<SignInAnswer<Tokens>> => {
    let response: Response;
    let text: string;
    try {
      response = await send(`${oauth}/token`, {
        method: "POST",
        headers: {
          accept: "application/json",
          authorization: `Basic ${btoa(`${clientId}:${clientSecret}`)}`,
          "content-type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({ resource, ...grant }).toString(),
      });
      text = await response.text();
    } catch (cause) {
      return { data: null, error: unreachable(cause) };
    }
    const { status } = response;
    let answer: TokenAnswer;
    try {
      answer = { ...JSON.parse(text) };
    } catch {
      return { data: null, error: unexpected(status) };
    }
    if (response.ok) {
      const data = tokensOf(answer);
      return data
        ? { data, error: null }
        : { data: null, error: unexpected(status) };
    }
    const reason = errorOf(answer.error);
    if (status >= SERVER_ERROR || status === RATE_LIMITED || !reason) {
      return { data: null, error: unexpected(status) };
    }
    if (answer.code === "TWO_FACTOR_SETUP_REQUIRED") {
      return refused("TWO_FACTOR_SETUP_REQUIRED");
    }
    return reason === "invalid_grant"
      ? refused(ended)
      : refused("SITE_NOT_ACCEPTED", reason);
  };

  const refreshing = new Map<string, Promise<SignInAnswer<Tokens>>>();

  const refreshOnce = async (refreshToken: string) => {
    const attempt = () =>
      requestTokens(
        { grant_type: "refresh_token", refresh_token: refreshToken },
        "SIGN_IN_ENDED",
      );
    let answer = await attempt();
    for (const delay of TWIN_REFRESH_DELAYS) {
      if (answer.error?.code !== "SIGN_IN_ENDED") {
        break;
      }
      // biome-ignore lint/performance/noAwaitInLoops: each try waits for the answer of the one before
      await pause(delay);
      answer = await attempt();
    }
    return answer;
  };

  return {
    start: async () => {
      const state = random();
      const verifier = random();
      const query = new URLSearchParams({
        response_type: "code",
        client_id: clientId,
        redirect_uri: redirectUri,
        scope: ["openid", "offline_access", ...scopes].join(" "),
        resource,
        state,
        code_challenge: await challengeOf(verifier),
        code_challenge_method: "S256",
      });
      return { state, url: `${oauth}/authorize?${query}`, verifier };
    },
    finish: async ({ state, url, verifier }) => {
      const query = new URL(url, redirectUri).searchParams;
      if (!(state && verifier) || query.get("state") !== state) {
        return refused("SIGN_IN_EXPIRED");
      }
      const error = query.get("error");
      if (error !== null) {
        return error === "access_denied"
          ? refused("SIGN_IN_CANCELLED")
          : refused("SITE_NOT_ACCEPTED", errorOf(error));
      }
      const code = query.get("code");
      return code
        ? await requestTokens(
            {
              grant_type: "authorization_code",
              code,
              code_verifier: verifier,
              redirect_uri: redirectUri,
            },
            "SIGN_IN_EXPIRED",
          )
        : refused("SIGN_IN_EXPIRED");
    },
    refresh: async (refreshToken) => {
      const running = refreshing.get(refreshToken);
      if (running) {
        return await running;
      }
      const refresh = refreshOnce(refreshToken);
      refreshing.set(refreshToken, refresh);
      try {
        return await refresh;
      } finally {
        refreshing.delete(refreshToken);
      }
    },
  };
};
