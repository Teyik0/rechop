import { expect } from "bun:test";

import { customerAccountRouter } from "@rechop/server/modules/customer-accounts";
import { eq } from "drizzle-orm";

import { customerIdentityTable } from "../../drizzle/schema";
import { spiceWorldStoreId, testDb } from "../setup";
import { googleCode } from "./auth-services";
import { visitorOn } from "./customers";
import { expectDefined, randomLowerString } from "./helper";

const EXPIRED = /;\s*max-age=0/iu;
const RETURN_MARK = "#rechop_google=";
const GOOGLE_ADDS = {
  authuser: "0",
  iss: "https://accounts.google.com",
  prompt: "consent",
  scope: "email profile openid",
};

export type GoogleProfile = Parameters<typeof googleCode>[0];

export const secretOf = () =>
  Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");

export const challengeOf = (verifier: string) =>
  new Bun.CryptoHasher("sha256").update(verifier).digest("base64url");

export const gmail = (over: Partial<GoogleProfile> = {}): GoogleProfile => ({
  email: `${randomLowerString(14)}@gmail.com`,
  email_verified: true,
  name: "Noé Castel",
  sub: randomLowerString(21),
  ...over,
});

export const identitiesOf = (customerId: string) =>
  testDb.db
    .select()
    .from(customerIdentityTable)
    .where(eq(customerIdentityTable.customerId, customerId));

export const codeAsked = ({ error }: { error: { value: unknown } | null }) => {
  expectDefined(error);
  const asked = error.value as { code?: string; codeId: string; email: string };
  expect(asked.code).toBe("EMAIL_CODE_REQUIRED");
  return asked;
};

export const passOf = (location: string | null) => {
  const [home = "", code = ""] = String(location).split(RETURN_MARK);
  return { code, home };
};

export const tabOn = (
  origin: string | null,
  storeId = spiceWorldStoreId,
  extra: Record<string, string> = {},
) => {
  const visitor = visitorOn(origin, storeId, extra);
  const jar = new Map<string, string>();
  const verifier = secretOf();
  const browse = async (url: string, cookies = [...jar.values()]) => {
    const response = await customerAccountRouter.handle(
      new Request(url, { headers: { cookie: cookies.join("; ") } }),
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
  const start = async () => {
    const { data, error } = await visitor.account.google.post({
      challenge: challengeOf(verifier),
    });
    if (error) {
      throw new Error(JSON.stringify(error.value));
    }
    expectDefined(data);
    return data.url;
  };
  const toGoogle = async () => {
    const left = await browse(await start());
    expect(left.status).toBe(303);
    return new URL(String(left.headers.get("location")));
  };
  const callbackOf = (
    consent: URL,
    answer: { code?: string; error?: string },
  ) => {
    const callback = new URL(String(consent.searchParams.get("redirect_uri")));
    callback.searchParams.set(
      "state",
      String(consent.searchParams.get("state")),
    );
    for (const [name, value] of Object.entries({ ...answer, ...GOOGLE_ADDS })) {
      callback.searchParams.set(name, value);
    }
    return callback.href;
  };
  const back = async (answer: { code?: string; error?: string }) =>
    await browse(callbackOf(await toGoogle(), answer));
  const returned = async (profile: GoogleProfile) => {
    const landed = await back({ code: googleCode(profile) });
    expect(landed.status).toBe(303);
    return passOf(landed.headers.get("location"));
  };
  const exchange = (code: string, secret = verifier) =>
    visitor.account.sessions.post({ google: { code, verifier: secret } });
  const enter = async (profile: GoogleProfile) => {
    const { code } = await returned(profile);
    const answer = await exchange(code);
    if (answer.data) {
      visitor.carry(answer.data.token);
    }
    return answer;
  };
  const signIn = async (profile: GoogleProfile) => {
    const { data, error } = await enter(profile);
    if (error) {
      throw new Error(JSON.stringify(error.value));
    }
    expectDefined(data);
    return data;
  };
  return {
    ...visitor,
    back,
    browse,
    callbackOf,
    enter,
    exchange,
    jar,
    returned,
    signIn,
    start,
    toGoogle,
    verifier,
  };
};
