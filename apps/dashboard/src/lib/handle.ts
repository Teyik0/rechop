import { STORE_HANDLE } from "@rechop/server/modules/stores/constants";

const MAX_HANDLE = 63;

const HANDLE_RULE =
  "Use lowercase letters, digits and inner hyphens, up to 63 characters.";

export const handleOf = (name: string) =>
  name
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, "-")
    .slice(0, MAX_HANDLE)
    .replace(/^-+|-+$/gu, "");

export const handleFormat = (handle: string) =>
  STORE_HANDLE.test(handle) ? undefined : { message: HANDLE_RULE };
