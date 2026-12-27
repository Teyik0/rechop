import { randomInt, timingSafeEqual } from "node:crypto";

import { env } from "@rechop/server/lib/env";
import {
  hashPassword,
  symmetricDecrypt,
  symmetricEncrypt,
  verifyPassword,
} from "better-auth/crypto";
import { isPasswordCompromised } from "better-auth/plugins/haveibeenpwned";
import { log } from "evlog";

import {
  BREACH_CHECK_MS,
  CODE_DIGITS,
  TOKEN_BYTES,
  TOKEN_PREFIX,
} from "../constants";

const keyed = (text: string) =>
  new Bun.CryptoHasher("sha256", env.BETTER_AUTH_SECRET)
    .update(text)
    .digest("hex");

export const newSecret = () =>
  Buffer.from(crypto.getRandomValues(new Uint8Array(TOKEN_BYTES))).toString(
    "base64url",
  );

export const newToken = () => `${TOKEN_PREFIX}${newSecret()}`;

export const tokenHash = (token: string) =>
  new Bun.CryptoHasher("sha256").update(token).digest("hex");

export const newCode = () =>
  String(randomInt(10 ** CODE_DIGITS)).padStart(CODE_DIGITS, "0");

export const codeHash = (id: string, code: string) =>
  keyed(`customer-code:${id}:${code}`);

export const sameHash = (stored: string, computed: string) =>
  stored.length === computed.length &&
  timingSafeEqual(Buffer.from(stored), Buffer.from(computed));

export const emailKey = (email: string) => keyed(`customer-email:${email}`);

const SEAL_KEY = keyed("customer-seal");

export async function seal<Kind extends string, Held extends object>(
  kind: Kind,
  held: Held,
  seconds: number,
) {
  return await symmetricEncrypt({
    key: SEAL_KEY,
    data: JSON.stringify({ ...held, kind, until: Date.now() + seconds * 1000 }),
  });
}

async function unsealed(sealed: string): Promise<unknown> {
  try {
    return JSON.parse(await symmetricDecrypt({ key: SEAL_KEY, data: sealed }));
  } catch {
    return null;
  }
}

export async function unseal<Held extends object>(
  kind: string,
  sealed: string,
): Promise<Held | undefined> {
  const held = (await unsealed(sealed)) as
    (Held & { kind: string; until: number }) | null;
  return held && held.kind === kind && held.until > Date.now()
    ? held
    : undefined;
}

export const sameText = (held: string, sent: string) =>
  sameHash(sha256(held), sha256(sent));

export const sha256 = (text: string) =>
  new Bun.CryptoHasher("sha256").update(text).digest("base64url");

const UNKNOWN_PASSWORD = hashPassword(Bun.randomUUIDv7());

export async function passwordMatches(
  hash: string | undefined,
  password: string,
) {
  try {
    return await verifyPassword({
      hash: hash ?? (await UNKNOWN_PASSWORD),
      password,
    });
  } catch {
    return false;
  }
}

async function unchecked() {
  await Bun.sleep(BREACH_CHECK_MS);
  return false;
}

export async function leaked(password: string) {
  try {
    return await Promise.race([isPasswordCompromised(password), unchecked()]);
  } catch (error) {
    log.warn({ message: "Password not checked against breaches", error });
    return false;
  }
}
