import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

import type { RechopAdmin, StartedSignIn, Tokens } from "@rechop/sdk/admin";
import { createRechopAdmin, messageOf, rechopSignIn } from "@rechop/sdk/admin";

const {
  RECHOP_API_URL,
  RECHOP_CLIENT_ID = "",
  RECHOP_CLIENT_SECRET = "",
  SESSION_KEY = "",
  SITE_URL = "http://localhost:3000",
} = process.env;
const api = RECHOP_API_URL ? { apiUrl: RECHOP_API_URL } : {};

const signIn = rechopSignIn({
  ...api,
  clientId: RECHOP_CLIENT_ID,
  clientSecret: RECHOP_CLIENT_SECRET,
  redirectUri: `${SITE_URL}/admin/callback`,
  scopes: ["catalog:write", "gallery:write"],
});

const key = Buffer.from(SESSION_KEY, "base64");
const IV = 12;
const TAG = 16;

const seal = (name: string, value: unknown) => {
  const iv = randomBytes(IV);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(Buffer.from(name));
  const text = Buffer.concat([
    cipher.update(JSON.stringify(value), "utf8"),
    cipher.final(),
  ]);
  return Buffer.concat([iv, cipher.getAuthTag(), text]).toString("base64url");
};

const unseal = <Value>(name: string, sealed: string): Value | null => {
  try {
    const bytes = Buffer.from(sealed, "base64url");
    const decipher = createDecipheriv(
      "aes-256-gcm",
      key,
      bytes.subarray(0, IV),
      { authTagLength: TAG },
    );
    decipher.setAAD(Buffer.from(name));
    decipher.setAuthTag(bytes.subarray(IV, IV + TAG));
    return JSON.parse(
      Buffer.concat([
        decipher.update(bytes.subarray(IV + TAG)),
        decipher.final(),
      ]).toString("utf8"),
    );
  } catch {
    return null;
  }
};

const cookie = (name: string, value: string, seconds: number) =>
  `${name}=${value}; Path=/admin; Max-Age=${seconds}; HttpOnly; Secure; SameSite=Lax`;

const kept = <Value>(request: Request, name: string) => {
  const found = (request.headers.get("cookie") ?? "")
    .split("; ")
    .find((one) => one.startsWith(`${name}=`));
  return found ? unseal<Value>(name, found.slice(name.length + 1)) : null;
};

const STARTED = "rechop_sign_in";
const SESSION = "rechop_session";
const TEN_MINUTES = 600;
const THIRTY_DAYS = 2_592_000;
const MINUTE = 60_000;

const sessionCookie = (tokens: Tokens) =>
  cookie(SESSION, seal(SESSION, tokens), THIRTY_DAYS);

const leaveFor = (location: string, ...cookies: string[]) => {
  const headers = new Headers({ location });
  for (const one of cookies) {
    headers.append("set-cookie", one);
  }
  return new Response(null, { status: 303, headers });
};

const goToSignIn = async () => {
  const started = await signIn.start();
  return leaveFor(
    started.url,
    cookie(STARTED, seal(STARTED, started), TEN_MINUTES),
  );
};

const comeBack = async (request: Request) => {
  const started = kept<StartedSignIn>(request, STARTED);
  const { data, error } = await signIn.finish({
    url: request.url,
    state: started?.state,
    verifier: started?.verifier,
  });
  return data
    ? leaveFor("/admin", sessionCookie(data), cookie(STARTED, "", 0))
    : new Response(messageOf(error, "fr"), { status: error.status || 503 });
};

type Page = (admin: RechopAdmin, request: Request) => Promise<Response>;

const isOurs = (request: Request) => request.headers.get("origin") === SITE_URL;

const opened = async (page: Page, admin: RechopAdmin, request: Request) => {
  try {
    return await page(admin, request);
  } catch (error) {
    console.error(error);
    return new Response(null, { status: 500 });
  }
};

const asMember = async (request: Request, page: Page) => {
  const session = kept<Tokens>(request, SESSION);
  if (!session) {
    return await goToSignIn();
  }
  let tokens = session;
  if (session.expiresAt < Date.now() + MINUTE) {
    const { data, error } = await signIn.refresh(session.refreshToken);
    if (error) {
      return error.code === "SIGN_IN_ENDED"
        ? await goToSignIn()
        : new Response(messageOf(error, "fr"), {
            status: error.status || 503,
          });
    }
    tokens = data;
  }
  const answer = await opened(
    page,
    createRechopAdmin({ ...api, accessToken: tokens.accessToken }),
    request,
  );
  if (answer.status === 401) {
    return await goToSignIn();
  }
  const headers = new Headers(answer.headers);
  headers.set("cache-control", "private, no-store");
  if (tokens !== session) {
    headers.append("set-cookie", sessionCookie(tokens));
  }
  return new Response(answer.body, { status: answer.status, headers });
};

const dishes: Page = async (admin) => {
  const { data, error } = await admin.products.list({ locale: "fr", take: 50 });
  return error
    ? new Response(messageOf(error, "fr"), { status: error.status || 503 })
    : Response.json(data.map(({ name, status }) => ({ name, status })));
};

const draft: Page = async (admin, request) => {
  const form = await request.formData();
  const { data, error } = await admin.products.update(
    String(form.get("id")),
    Number(form.get("version")),
    { status: "DRAFT" },
  );
  return error
    ? new Response(messageOf(error, "fr"), { status: error.status || 503 })
    : Response.json({ status: data.status, version: data.version });
};

export const backOffice = async (request: Request): Promise<Response> => {
  if (request.method !== "GET" && !isOurs(request)) {
    return new Response(null, { status: 403 });
  }
  switch (`${request.method} ${new URL(request.url).pathname}`) {
    case "GET /admin/callback":
      return await comeBack(request);
    case "GET /admin":
      return await asMember(request, dishes);
    case "POST /admin/draft":
      return await asMember(request, draft);
    case "POST /admin/sign-out":
      return leaveFor("/", cookie(SESSION, "", 0));
    default:
      return new Response(null, { status: 404 });
  }
};
