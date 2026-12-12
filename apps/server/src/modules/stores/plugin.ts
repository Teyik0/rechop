import { storeOfOrigin } from "@rechop/server/lib/hosts";
import { requestOrigin } from "@rechop/server/plugins/auth.plugin";
import { Elysia } from "elysia";

import { localeCode } from "../locales/model";
import { t } from "../shared";
import {
  ShopOriginRequired,
  StoreLocaleNotServed,
  StoreNotFound,
} from "./errors";
import { liveShop } from "./helpers/queries";
import { storeParams } from "./model";

export const storePlugin = new Elysia({
  normalize: false,
  name: "store",
}).macro({
  liveStore: {
    params: storeParams,
    async derive({ params }) {
      const shop = await liveShop(params.storeId);
      return shop ? { shop } : new StoreNotFound();
    },
  },
  storeLocale: {
    params: storeParams,
    query: t.Object({ locale: localeCode }),
    async derive({ params, query }) {
      const shop = await liveShop(params.storeId);
      if (!shop) {
        return new StoreNotFound();
      }
      return shop.locales.some(({ code }) => code === query.locale)
        ? { shop }
        : new StoreLocaleNotServed();
    },
  },
  shopperStore: {
    async derive({ request }) {
      return { shopper: await storeOfOrigin(await requestOrigin(request)) };
    },
  },
  originStore: {
    async derive({ request }) {
      const origin = await requestOrigin(request);
      const shop = await storeOfOrigin(origin);
      return shop ? { shop: { ...shop, origin } } : new ShopOriginRequired();
    },
  },
});
