import { Elysia } from "elysia";

import { availableLocale } from "./helpers/queries";

export const localePlugin = new Elysia({
  normalize: false,
  name: "locale",
}).macro({
  liveLocale: {
    async beforeHandle({ query }) {
      return await availableLocale(String(query.locale));
    },
  },
});
