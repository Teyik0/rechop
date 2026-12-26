import { storeOfOrigin } from "@rechop/server/lib/hosts";
import {
  delegatedUsers,
  requestOrigin,
} from "@rechop/server/plugins/auth.plugin";
import { Elysia } from "elysia";

import { localeCode } from "../locales/model";
import { t } from "../shared";
import { CATALOG_CACHE } from "./constants";
import {
  ShopOriginRequired,
  StoreLocaleNotServed,
  StoreNotFound,
} from "./errors";
import { liveShop } from "./helpers/queries";
import { storeParams } from "./model";

export async function originRefusal(request: Request, storeId: string) {
  const origin =
    delegatedUsers.get(request)?.origin ?? (await requestOrigin(request));
  const shop = await storeOfOrigin(origin);
  return shop?.id === storeId ? undefined : new ShopOriginRequired();
}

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
  anySite: {
    detail: { "x-any-site": true },
    afterHandle({ request, responseValue, set }) {
      if (!(responseValue instanceof Error)) {
        set.headers["cache-control"] =
          request.method === "GET" ? CATALOG_CACHE : "private, no-store";
      }
    },
    error({ set }) {
      Reflect.deleteProperty(set.headers, "cache-control");
    },
  },
  shopper: {
    params: storeParams,
    async derive({ params, request }) {
      return (await originRefusal(request, params.storeId)) ?? {};
    },
  },
});
