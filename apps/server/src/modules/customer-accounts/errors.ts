import { HTTPError } from "elysia";

import { CHECKOUT_HOLD_MS } from "../orders/constants";
import type { GoogleFailure } from "./constants";
import {
  CODE_ATTEMPTS,
  CODE_MINUTES,
  GOOGLE_RETURN_SECONDS,
} from "./constants";

export class SessionRequired extends HTTPError.id(
  "SESSION_REQUIRED",
  "Unauthorized",
) {
  override readonly detail =
    "Sign the customer in first: this needs their session token of this store, sent as Authorization: Bearer.";
}

export class InvalidCredentials extends HTTPError.id(
  "INVALID_CREDENTIALS",
  "Unauthorized",
) {
  override readonly detail =
    "This email and this password do not sign in. A code sent by email always does.";
}

export class CodeInvalid extends HTTPError.id(
  "CODE_INVALID",
  "Unprocessable Content",
) {
  override readonly detail = `This code is wrong, was already used, or is older than ${CODE_MINUTES} minutes. A code allows ${CODE_ATTEMPTS} tries and only does what its email says: ask for a new one.`;
}

export class PasswordCompromised extends HTTPError.id(
  "PASSWORD_COMPROMISED",
  "Unprocessable Content",
) {
  override readonly detail =
    "This password appeared in a data breach: choose another one. The code still works.";
}

export class AccountNameRequired extends HTTPError.id(
  "ACCOUNT_NAME_REQUIRED",
  "Unprocessable Content",
) {
  override readonly detail =
    "This account has no name yet: save one (PATCH account) before ordering with it.";
}

export class OrderAwaitingPayment extends HTTPError.id(
  "ORDER_AWAITING_PAYMENT",
  "Conflict",
) {
  override readonly detail = `An order of this account awaits its payment. Pay it, or try again once it expires, ${CHECKOUT_HOLD_MS / 60_000} minutes after it was placed. The code still works.`;
}

const limited = <const Code extends string>(
  code: Code,
  told: (resetAt: string) => string,
) =>
  class extends HTTPError.id(code, "Too Many Requests") {
    readonly resetAt: Date;

    constructor(resetAt: Date) {
      super(told(resetAt.toISOString()));
      this.resetAt = resetAt;
    }

    override extension() {
      return { resetAt: this.resetAt.toISOString() };
    }
  };

export class CodeLimitReached extends limited(
  "CODE_LIMIT_REACHED",
  (resetAt) =>
    `Too many codes were asked for this email or from this network. Use the last one received, or retry after ${resetAt}.`,
) {}

export class SignInLimitReached extends limited(
  "SIGN_IN_LIMIT_REACHED",
  (resetAt) =>
    `Too many wrong passwords: the password is closed until ${resetAt}. A code sent by email still signs in.`,
) {}

export class GoogleLimitReached extends limited(
  "GOOGLE_LIMIT_REACHED",
  (resetAt) =>
    `Too many sign-ins with Google were started from this network. Retry after ${resetAt}, or sign in with a code sent by email.`,
) {}

export class GoogleUnavailable extends HTTPError.id(
  "GOOGLE_UNAVAILABLE",
  "Service Unavailable",
) {
  override readonly detail =
    "Signing in with Google is not possible right now. A code sent by email still signs in.";
}

export class GoogleSignInCancelled extends HTTPError.id(
  "GOOGLE_SIGN_IN_CANCELLED",
  "Unprocessable Content",
) {
  override readonly detail =
    "The customer left Google without choosing an account: nobody was signed in.";
}

export class GoogleEmailUnverified extends HTTPError.id(
  "GOOGLE_EMAIL_UNVERIFIED",
  "Unprocessable Content",
) {
  override readonly detail =
    "Google has not verified the email address of this account, so it opens nothing. A code sent by email still signs in.";
}

export class SignInExpired extends HTTPError.id(
  "SIGN_IN_EXPIRED",
  "Unprocessable Content",
) {
  override readonly detail = `This sign-in with Google is no longer valid: it was already used, is older than ${GOOGLE_RETURN_SECONDS} seconds, or was started from another tab, another site or another store. Start it again.`;
}

export const GOOGLE_REFUSALS = {
  cancelled: GoogleSignInCancelled,
  expired: SignInExpired,
  unavailable: GoogleUnavailable,
  unverified: GoogleEmailUnverified,
} satisfies Record<GoogleFailure, unknown>;

export class EmailCodeRequired extends HTTPError.id(
  "EMAIL_CODE_REQUIRED",
  "Forbidden",
) {
  readonly email: string;
  readonly codeId: string;

  constructor(email: string, codeId: string) {
    super(
      "Google does not manage this email address, so it cannot prove it alone the first time: a code was just sent to it. Sign in with that code (its id is codeId) and Google is linked to the account, then opens it alone.",
    );
    this.email = email;
    this.codeId = codeId;
  }

  override extension() {
    return { email: this.email, codeId: this.codeId };
  }
}

export class CodeNotSent extends HTTPError.id(
  "CODE_NOT_SENT",
  "Service Unavailable",
) {
  override readonly detail =
    "The email could not be sent. Ask for a code again in a moment.";
}
