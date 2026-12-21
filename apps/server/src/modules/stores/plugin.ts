import { storeOfOrigin } from "@rechop/server/lib/hosts";
import { openToSite } from "@rechop/server/lib/hosts/sites";
import {
  delegatedUsers,
  requestOrigin,
} from "@rechop/server/plugins/auth.plugin";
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
    async derive({ params, request, set }) {
      const [shop] = await Promise.all([
        liveShop(params.storeId),
        openToSite(params.storeId, request, set.headers),
      ]);
      return shop ? { shop } : new StoreNotFound();
    },
  },
  storeLocale: {
    params: storeParams,
    query: t.Object({ locale: localeCode }),
    async derive({ params, query, request, set }) {
      const [shop] = await Promise.all([
        liveShop(params.storeId),
        openToSite(params.storeId, request, set.headers),
      ]);
      if (!shop) {
        return new StoreNotFound();
      }
      return shop.locales.some(({ code }) => code === query.locale)
        ? { shop }
        : new StoreLocaleNotServed();
    },
  },
  shopper: {
    params: storeParams,
    async derive({ params, request }) {
      const origin =
        delegatedUsers.get(request)?.origin ?? (await requestOrigin(request));
      const shop = await storeOfOrigin(origin);
      return shop?.id === params.storeId
        ? { origin }
        : new ShopOriginRequired();
    },
  },
});
