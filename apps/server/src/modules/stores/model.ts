import type { UnwrapSchema } from "elysia";

import { originOf } from "../../lib/origins";
import { localeCode, MAX_LOCALES } from "../locales/model";
import { t, uuid } from "../shared";
import {
  LOOPBACK_IP,
  MAX_STORE_DOMAINS,
  NUMERIC_HOST,
  STORE_HANDLE,
  STORE_HOST,
} from "./constants";

export const handle = t.String({
  pattern: STORE_HANDLE.source,
  maxLength: 63,
  description: "One DNS label: lowercase letters, digits and inner hyphens.",
});

export const host = t.String({
  pattern: STORE_HOST.source,
  maxLength: 253,
  description:
    "A domain as browsers send it in Host: lowercase, with its port if any.",
});

const domain = t.Refine(
  host,
  (value: string) =>
    URL.parse(originOf(value))?.host === value &&
    (new RegExp(LOOPBACK_IP, "u").test(value) ||
      !new RegExp(NUMERIC_HOST, "u").test(value)),
  () =>
    "A domain name as browsers send it: no IP address, no default port (443, or 80 on localhost), and a port up to 65535.",
);

export const storeName = t.String({ minLength: 1, maxLength: 100 });

export const storeParams = t.Object({ storeId: uuid });
export type storeParams = UnwrapSchema<typeof storeParams>;

export const hostParams = t.Object({ host });
export type hostParams = UnwrapSchema<typeof hostParams>;

export const servedLocale = t.ObjectClosed({
  code: localeCode,
  isDefault: t.Boolean(),
});
export type servedLocale = UnwrapSchema<typeof servedLocale>;

export const locales = t.Array(servedLocale, {
  minItems: 1,
  maxItems: MAX_LOCALES,
});

export const hostResult = t.ObjectClosed({
  id: uuid,
  name: storeName,
  locales,
});
export type hostResult = UnwrapSchema<typeof hostResult>;

export const storeResult = t.ObjectClosed({
  id: uuid,
  handle,
  name: storeName,
  locales,
  domains: t.Array(host, { maxItems: MAX_STORE_DOMAINS }),
  createdAt: t.Date(),
  updatedAt: t.Date(),
});
export type storeResult = UnwrapSchema<typeof storeResult>;

export const storeList = t.ArrayUnbounded(storeResult);

const servedLocales = t.Array(localeCode, {
  minItems: 1,
  maxItems: MAX_LOCALES,
  uniqueItems: true,
});

export const postBody = t.Refine(
  t.ObjectClosed({
    name: storeName,
    handle,
    locales: servedLocales,
    defaultLocale: localeCode,
    domains: t.Optional(
      t.Array(domain, { maxItems: MAX_STORE_DOMAINS, uniqueItems: true }),
    ),
  }),
  ({ locales: served, defaultLocale }) => served.includes(defaultLocale),
  () => "defaultLocale must be one of locales.",
);
export type postBody = UnwrapSchema<typeof postBody>;

export const patchBody = t.ObjectClosed({
  name: t.Optional(storeName),
  defaultLocale: t.Optional(localeCode),
  locales: t.Optional(t.References("Language", MAX_LOCALES, localeCode)),
  domains: t.Optional(t.References("Domain", MAX_STORE_DOMAINS, domain)),
});
export type patchBody = UnwrapSchema<typeof patchBody>;
