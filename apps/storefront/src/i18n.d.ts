import type { languageCode } from "@rechop/server/modules/locales/model";

declare module "@teyik0/furin/routes" {
  interface Register {
    locale: languageCode;
    site: string;
  }
}
