import { HTTPError } from "elysia";

import { unresolved } from "../errors";
import type { languageCode } from "../locales/model";

const quoted = (values: string[]) =>
  values.map((value) => `"${value}"`).join(", ");

export class StoreNotFound extends HTTPError.id(
  "STORE_NOT_FOUND",
  "Not Found",
) {
  override readonly detail = "This store does not exist";
}

export class StoreHandleTaken extends HTTPError.id(
  "STORE_HANDLE_TAKEN",
  "Conflict",
) {
  static readonly constraints = ["23505:Store_handle_key"];
  override readonly detail = "Another store already uses this handle";
}

export class StoreHandleReserved extends HTTPError.id(
  "STORE_HANDLE_RESERVED",
  "Unprocessable Content",
) {
  static readonly constraints = ["23514:Store_handle_check"];
  override readonly detail =
    "This handle names a host of the platform: choose another one";
}

export class StoreDomainTaken extends HTTPError.id(
  "STORE_DOMAIN_TAKEN",
  "Conflict",
) {
  static readonly constraints = ["23505:StoreDomain_pkey"];
  override readonly detail = "Another store already serves this domain";
}

export class StoreDomainsFull extends HTTPError.id(
  "STORE_DOMAINS_FULL",
  "Conflict",
) {
  static readonly constraints = ["23514:StoreDomain_limit_check"];
  override readonly detail =
    "A store serves at most 10 domains: remove one, in the same call or before.";
}

export class StoreLocaleIsDefault extends HTTPError.id(
  "STORE_LOCALE_IS_DEFAULT",
  "Conflict",
) {
  override readonly detail =
    "The default language of a store cannot be removed: make another language the default, in the same call or before.";
}

export class StoreLocaleOffline extends unresolved("STORE_LOCALE_OFFLINE") {
  constructor(field: string, locales: languageCode[]) {
    super(
      field,
      `${quoted(locales)} ${locales.length === 1 ? "is" : "are"} not live: a store serves only live languages. Put ${locales.length === 1 ? "it" : "them"} live with update_language first.`,
      { locales },
    );
  }
}

export class DefaultLocaleNotServed extends unresolved(
  "DEFAULT_LOCALE_NOT_SERVED",
) {
  constructor(locale: languageCode) {
    super(
      "defaultLocale",
      `The store does not serve "${locale}": add it to locales first.`,
      { locales: [locale] },
    );
  }
}
