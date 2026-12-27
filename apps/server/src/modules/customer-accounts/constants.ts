export const CODE_PURPOSES = ["signIn", "password", "deletion"] as const;
export type CodePurpose = (typeof CODE_PURPOSES)[number];

export const SESSION_VIAS = ["password", "code", "google"] as const;
export type SessionVia = (typeof SESSION_VIAS)[number];

export const IDENTITY_PROVIDERS = ["google"] as const;

export const TOKEN_PREFIX = "rcs_";
export const TOKEN_BYTES = 32;
export const BEARER_TOKEN = /^Bearer (?<token>rcs_[\w-]{43})$/u;

export const CODE_DIGITS = 6;
export const CODE_MINUTES = 10;
export const CODE_ATTEMPTS = 5;

export const MAX_SESSIONS = 20;
export const BREACH_CHECK_MS = 3000;
export const SESSION_IDLE_DAYS = 30;
export const SESSION_MAX_DAYS = 180;
export const SEEN_EVERY_MINUTES = 60;

export const MIN_PASSWORD_LENGTH = 8;
export const MAX_PASSWORD_LENGTH = 128;
export const MAX_NAME_LENGTH = 100;
export const MAX_USER_AGENT_LENGTH = 300;

export const GOOGLE_START_SECONDS = 60;
export const GOOGLE_STATE_SECONDS = 600;
export const GOOGLE_RETURN_SECONDS = 60;
export const GOOGLE_COOKIE = "rcs_google_";
export const GOOGLE_COOKIES_KEPT = 4;
export const GOOGLE_RETURN_MARK = "rechop_google";
export const GOOGLE_PREFIX = "/stores/google";
export const GOOGLE_START_PATH = `${GOOGLE_PREFIX}/start`;
export const GOOGLE_CALLBACK_PATH = `${GOOGLE_PREFIX}/callback`;
export type GoogleFailure =
  "cancelled" | "expired" | "unavailable" | "unverified";
export const GOOGLE_ISSUERS = new Set([
  "https://accounts.google.com",
  "accounts.google.com",
]);
export const GOOGLE_MAIL = new Set(["gmail.com", "googlemail.com"]);
export const MAX_EMAIL_LENGTH = 254;
export const CHALLENGE = "^[A-Za-z0-9_-]{43}$";
export const VERIFIER = "^[A-Za-z0-9_-]{43,128}$";
