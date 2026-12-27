import { STORE_HANDLE } from "@rechop/server/modules/stores/constants";

import { m } from "../paraglide/messages";

const MAX_HANDLE = 63;

export const handleOf = (name: string) =>
  name
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, "-")
    .slice(0, MAX_HANDLE)
    .replace(/^-+|-+$/gu, "");

export const handleFormat = (handle: string) =>
  STORE_HANDLE.test(handle) ? undefined : { message: m.common_handle_rule() };
