import { storeOfOrigin } from "@rechop/server/lib/hosts";
import {
  delegatedUsers,
  requestOrigin,
} from "@rechop/server/plugins/auth.plugin";
import { Elysia } from "elysia";

import { SessionRequired } from "../customer-accounts/errors";
import {
  customerOfToken,
  tokenOf,
} from "../customer-accounts/helpers/sessions";
import { localeCode } from "../locales/model";
import { t } from "../shared";
import { CATALOG_CACHE } from "./constants";
import {
  OriginNotAllowed,
  ShopOriginRequired,
  StoreLocaleNotServed,
  StoreNotFound,
} from "./errors";
import { liveShop } from "./helpers/queries";
import { entryOrigin } from "./helpers/site-proof";
import { storeParams } from "./model";

export async function originRefusal(request: Request, storeId: string) {
  const origin =
    delegatedUsers.get(request)?.origin ?? (await requestOrigin(request));
  const shop = await storeOfOrigin(origin);
  return shop?.id === storeId ? undefined : new ShopOriginRequired();
}

async function signedIn(request: Request, storeId: string) {
  const shop = await liveShop(storeId);
  if (!shop) {
    return new StoreNotFound();
  }
  const token = tokenOf(request);
  const customer = token
    ? await customerOfToken(shop, token, request.headers.get("origin"))
    : undefined;
  return {
    customer: customer ?? null,
    shop,
    staleToken: Boolean(token) && !customer,
    withToken: Boolean(token),
  };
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
  customer: {
    params: storeParams,
    detail: { "x-customer": "required" },
    async derive({ params, request, set }) {
      set.headers["cache-control"] = "private, no-store";
      const found = await signedIn(request, params.storeId);
      if (found instanceof Error) {
        return found;
      }
      const { customer, shop } = found;
      return customer ? { customer, shop } : new SessionRequired();
    },
  },
  customerIfAny: {
    params: storeParams,
    detail: { "x-customer": "optional" },
    async derive({ params, request, set }) {
      const found = await signedIn(request, params.storeId);
      if (found instanceof Error) {
        return found;
      }
      const { customer, shop, staleToken, withToken } = found;
      if (withToken) {
        set.headers["cache-control"] = "private, no-store";
      }
      return { customer, shop, staleToken };
    },
  },
  ownSite: {
    params: storeParams,
    detail: { "x-own-site": true },
    async derive({ params, request, set }) {
      set.headers["cache-control"] = "private, no-store";
      const shop = await liveShop(params.storeId);
      if (!shop) {
        return new StoreNotFound();
      }
      const origin = await entryOrigin(shop, request.headers.get("origin"));
      return origin ? { origin, shop } : new OriginNotAllowed();
    },
  },
});
