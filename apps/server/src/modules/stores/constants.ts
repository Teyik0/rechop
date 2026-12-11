const LABEL = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";

export const STORE_HANDLE = new RegExp(`^${LABEL}$`, "u");

export const RESERVED_HANDLES = ["api", "app", "www"] as const;

export const STORE_HOST = new RegExp(
  `^${LABEL}(?:\\.${LABEL})*(?::[0-9]{1,5})?$`,
  "u",
);

export const MAX_STORE_DOMAINS = 10;
export const MAX_STORES = 100;
