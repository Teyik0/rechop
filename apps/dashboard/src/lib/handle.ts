import { STORE_HANDLE } from "@rechop/server/modules/stores/constants";

import { m } from "../paraglide/messages";

export const handleFormat = (handle: string) =>
  STORE_HANDLE.test(handle) ? undefined : { message: m.common_handle_rule() };
