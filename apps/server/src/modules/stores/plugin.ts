import { storeOfOrigin } from "@spice-world/server/lib/hosts";
import { requestOrigin } from "@spice-world/server/plugins/auth.plugin";
import { Elysia } from "elysia";

import { localeCode } from "../locales/model";
import { t } from "../shared";
import { liveShop } from "./helpers/queries";
import { storeParams } from "./model";

const STORE_NOT_FOUND = {
  code: "STORE_NOT_FOUND",
  detail: "This store does not exist",
} as const;

export const storePlugin = new Elysia({
  normalize: false,
  name: "store",
}).macro({
  liveStore: {
    params: storeParams,
    async derive({ params, problem }) {
      const shop = await liveShop(params.storeId);
      return shop ? { shop } : problem("Not Found", STORE_NOT_FOUND);
    },
  },
  storeLocale: {
    params: storeParams,
    query: t.Object({ locale: localeCode }),
    async derive({ params, query, problem }) {
      const shop = await liveShop(params.storeId);
      if (!shop) {
        return problem("Not Found", STORE_NOT_FOUND);
      }
      return shop.locales.some(({ code }) => code === query.locale)
        ? { shop }
        : problem("Not Found", {
            code: "STORE_LOCALE_NOT_SERVED",
            detail: "This store does not serve this language",
          });
    },
  },
  originStore: {
    async derive({ request, problem }) {
      const origin = await requestOrigin(request);
      const shop = await storeOfOrigin(origin);
      return shop
        ? { shop: { ...shop, origin } }
        : problem("Forbidden", {
            code: "SHOP_ORIGIN_REQUIRED",
            detail: "This request must come from the domain of a live store",
          });
    },
  },
});
