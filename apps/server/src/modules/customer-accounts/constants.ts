export const CODE_PURPOSES = ["signIn", "password", "deletion"] as const;
export type CodePurpose = (typeof CODE_PURPOSES)[number];

export const SESSION_VIAS = ["password", "code", "google"] as const;
export type SessionVia = (typeof SESSION_VIAS)[number];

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
