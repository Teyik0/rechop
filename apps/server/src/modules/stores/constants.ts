const LABEL = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";

export const STORE_HANDLE = new RegExp(`^${LABEL}$`, "u");

export const RESERVED_HANDLES = ["api", "dashboard", "www"] as const;

export const MAX_STORE_NAME = 100;

export const HOST_TTL_MS = 30_000;

const PORT =
  "(?::(?:[1-9][0-9]{0,3}|[1-5][0-9]{4}|6[0-4][0-9]{3}|65[0-4][0-9]{2}|655[0-2][0-9]|6553[0-5]))?";

export const STORE_HOST = new RegExp(`^${LABEL}(?:\\.${LABEL})*${PORT}$`, "u");

const MAX_CACHE_TAG_LENGTH = 256;

export const MAX_HOST_LENGTH = MAX_CACHE_TAG_LENGTH - "host:".length;

export const LOOPBACK_NAME = "(?:localhost|127\\.0\\.0\\.1|.+\\.localhost)";

export const LOOPBACK_IP = "^127\\.0\\.0\\.1(?::|$)";

export const NUMERIC_HOST = "(?:^|\\.)(?:[0-9]+|0x[0-9a-f]*)(?::[0-9]+)?$";

export const ASSORTMENTS = ["ALL", "SELECTED"] as const;

export const MAX_ASSORTMENT_EDITS = 1000;
