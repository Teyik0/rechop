import type { languageCode } from "@rechop/server/modules/locales/model";

import type { shopSite } from "./lib/site";

declare module "@teyik0/furin/routes" {
  interface Register {
    locale: languageCode;
    site: typeof shopSite;
  }
}
