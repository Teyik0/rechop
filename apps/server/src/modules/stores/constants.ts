const LABEL = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";

export const STORE_HANDLE = new RegExp(`^${LABEL}$`, "u");

export const RESERVED_HANDLES = ["api", "app", "www"] as const;

const PORT =
  "(?::(?:[1-9][0-9]{0,3}|[1-5][0-9]{4}|6[0-4][0-9]{3}|65[0-4][0-9]{2}|655[0-2][0-9]|6553[0-5]))?";

export const STORE_HOST = new RegExp(`^${LABEL}(?:\\.${LABEL})*${PORT}$`, "u");

export const LOOPBACK_HOST = "^(?:localhost|127\\.0\\.0\\.1|.+\\.localhost)";

export const LOOPBACK_IP = "^127\\.0\\.0\\.1(?::|$)";

export const NUMERIC_HOST = "(?:^|\\.)(?:[0-9]+|0x[0-9a-f]*)(?::[0-9]+)?$";

export const MAX_STORE_DOMAINS = 10;
