import { randomInt, timingSafeEqual } from "node:crypto";

import { env } from "@rechop/server/lib/env";
import { hashPassword, verifyPassword } from "better-auth/crypto";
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

export const newToken = () =>
  `${TOKEN_PREFIX}${Buffer.from(
    crypto.getRandomValues(new Uint8Array(TOKEN_BYTES)),
  ).toString("base64url")}`;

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
