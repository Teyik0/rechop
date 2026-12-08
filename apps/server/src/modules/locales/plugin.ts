import { Elysia } from "elysia";

import { t } from "../shared";
import { availableLocale } from "./helpers/queries";
import { localeCode } from "./model";

export const localePlugin = new Elysia({
  normalize: false,
  name: "locale",
}).macro({
  liveLocale: {
    query: t.Object({ locale: localeCode }),
    async beforeHandle({ query }) {
      return await availableLocale(query.locale);
    },
  },
});
