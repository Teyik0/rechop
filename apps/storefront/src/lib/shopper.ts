import {
  PROXY_SECRET_HEADER,
  PUBLIC_ORIGIN_HEADER,
} from "@rechop/server/client";
import { originOf } from "@rechop/server/lib/hosts/origins";
import { createIsomorphicFn } from "@teyik0/furin";

import { env } from "./env";

export const shopperHeaders = createIsomorphicFn()
  .server((site: string, cookie: string | undefined) => ({
    cookie: cookie ?? "",
    [PUBLIC_ORIGIN_HEADER]: originOf(site),
    ...(env.PROXY_SECRET && { [PROXY_SECRET_HEADER]: env.PROXY_SECRET }),
  }))
  .client(() => ({}));
