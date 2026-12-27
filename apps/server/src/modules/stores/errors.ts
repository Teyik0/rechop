import { HTTPError } from "elysia";

import { unresolved } from "../errors";
import type { languageCode } from "../locales/model";
import { PLANS } from "../subscriptions/constants";
import { MAX_GALLERY_PHOTOS, MAX_STORE_SITES } from "./constants";
import type * as StoreModel from "./model";
import type { country } from "./model";

const quoted = (values: string[]) =>
  values.map((value) => `"${value}"`).join(", ");

export class StoreNotFound extends HTTPError.id(
  "STORE_NOT_FOUND",
  "Not Found",
) {
  override readonly detail = "This store does not exist";
}

export class StoreOwnerRequired extends HTTPError.id(
  "STORE_OWNER_REQUIRED",
  "Forbidden",
) {
  override readonly detail = "Only an owner creates a store";
}

export class StoreLimit extends HTTPError.id("STORE_LIMIT", "Conflict") {
  static readonly constraints = ["23514:Store_limit_check"];
  override readonly detail = `Your plan has no store left: Free and Pro include ${PLANS.FREE.stores}, Max up to ${PLANS.MAX.stores}. From Free or Pro, an owner can take Max on Settings > Organization. The stores already open keep selling.`;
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

export class StoreLocaleNotServed extends HTTPError.id(
  "STORE_LOCALE_NOT_SERVED",
  "Not Found",
) {
  override readonly detail = "This store does not serve this language";
}

export class OriginNotAllowed extends HTTPError.id(
  "ORIGIN_NOT_ALLOWED",
  "Forbidden",
) {
  override readonly detail =
    "A customer signs in from a page of the store only: call this from their browser, on a domain proven for this store or on http://localhost.";
}

export class ShopOriginRequired extends HTTPError.id(
  "SHOP_ORIGIN_REQUIRED",
  "Forbidden",
) {
  override readonly detail =
    "This request must come from a domain of this store";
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

export class StoreProductUnknown extends unresolved("PRODUCT_NOT_FOUND") {
  static readonly constraints = ["23503:StoreProduct_productId_fkey"];

  constructor(ids?: string[]) {
    super(
      "products",
      ids
        ? `There is no product ${ids.join(", ")}. Use product ids from list_products.`
        : "One or more products do not exist. Use product ids from list_products.",
      { ids },
    );
  }
}

export class PhotoNotFound extends unresolved("PHOTO_NOT_FOUND") {
  constructor(ids: string[]) {
    super(
      "gallery",
      `The gallery of this store has no photo ${ids.join(", ")}. Use photo ids from get_store.`,
      { ids },
    );
  }
}

export class GalleryFull extends unresolved("GALLERY_FULL") {
  constructor(count: number) {
    super(
      "gallery",
      `The gallery of a store holds at most ${MAX_GALLERY_PHOTOS} photos: this call would leave ${count}. Delete some in the same call, or add fewer.`,
    );
  }
}

export class InvalidPhotoPositions extends unresolved(
  "INVALID_PHOTO_POSITIONS",
) {
  constructor(count: number) {
    super(
      "gallery",
      `Photo positions must be 0 to ${count - 1}, each used once. Move the other photos in the same call when you add, delete or reorder one.`,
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

export class StoreUnknown extends unresolved("STORE_NOT_FOUND") {
  constructor(ids: string[], field = "prices") {
    super(
      field,
      `There is no store ${ids.join(", ")}. Use store ids from list_stores.`,
      { ids },
    );
  }
}

export class StoreCurrencyMismatch extends HTTPError.id(
  "STORE_CURRENCY_MISMATCH",
  "Conflict",
) {
  static readonly constraints = ["23503:Store_currency_fkey"];
  override readonly detail =
    "A store sells in the currency of its prices: share or copy the prices of a store in the same currency, or send prices: {} with the new currency to start from empty prices.";
}

export class ShippingRateUnknown extends unresolved("SHIPPING_RATE_NOT_FOUND") {
  constructor(countries: country[]) {
    super(
      "shipping",
      `The store does not ship to ${countries.join(", ")}: create the rate first.`,
      { ids: countries },
    );
  }
}

const shippingConflict = <const Code extends string>(
  code: Code,
  explain: (countries: string) => string,
) =>
  class extends HTTPError.id(code, "Conflict") {
    readonly countries: country[];

    constructor(countries: country[]) {
      super(explain(countries.join(", ")));
      this.countries = countries;
    }

    override extension() {
      return { countries: this.countries };
    }
  };

export class ShippingRateExists extends shippingConflict(
  "SHIPPING_RATE_EXISTS",
  (countries) =>
    `The store already ships to ${countries}: update the rate instead.`,
) {}

export class ShippingCurrencyMismatch extends shippingConflict(
  "SHIPPING_CURRENCY_MISMATCH",
  (countries) =>
    `The shipping rates of ${countries} are in the store's current currency: update or delete each of them in the same call.`,
) {}

export class CountryNotShipped extends unresolved("COUNTRY_NOT_SHIPPED") {
  constructor(to?: country) {
    super(
      "delivery.address.country",
      to
        ? `This store does not ship to ${to}.`
        : "This store does not ship anywhere yet.",
    );
  }
}

export class StorePricesSellPublished extends HTTPError.id(
  "STORE_PRICES_SELL_PUBLISHED",
  "Conflict",
) {
  readonly count: number;
  readonly ids: string[];

  constructor(count: number, ids: string[]) {
    super(
      `${count} published product(s) have a price above 0 only in this store, whose prices no other store shares: changing its prices would leave them unsold everywhere. Price them in another store or unpublish them first.`,
    );
    this.count = count;
    this.ids = ids;
  }

  override extension() {
    return { count: this.count, ids: this.ids };
  }
}

export class SiteNotAllowed extends unresolved("SITE_NOT_ALLOWED") {
  constructor(hosts: string[]) {
    super(
      "sites",
      `${quoted(hosts)} cannot be a merchant's site: send a public domain without a port, such as shop.example.com, outside the platform's.`,
      { ids: hosts },
    );
  }
}

export class StoreSiteLimit extends HTTPError.id(
  "STORE_SITE_LIMIT",
  "Conflict",
) {
  override readonly detail = `A store has at most ${MAX_STORE_SITES} sites: remove one first.`;
}

export class SiteNotFound extends HTTPError.id("SITE_NOT_FOUND", "Not Found") {
  override readonly detail =
    "This store has no such site: add it with update_store first.";
}

export class SiteNotProven extends HTTPError.id(
  "SITE_NOT_PROVEN",
  "Unprocessable Content",
) {
  readonly proof: StoreModel.siteProof;

  constructor(proof: StoreModel.siteProof) {
    super(
      `The TXT record that proves this domain is not visible yet: add a TXT record named ${proof.name} with the value ${proof.value} at the domain's DNS host, then verify again. A DNS change can take up to an hour to show.`,
    );
    this.proof = proof;
  }

  override extension() {
    return { proof: this.proof };
  }
}

export class SiteTaken extends HTTPError.id("SITE_TAKEN", "Conflict") {
  static readonly constraints = ["23505:StoreSite_host_key"];
  override readonly detail =
    "Another store proved this domain at the same time: verify again.";
}

export class DnsUnavailable extends HTTPError.id(
  "DNS_UNAVAILABLE",
  "Service Unavailable",
) {
  override readonly detail =
    "Public DNS could not be read to verify this domain: try again in a minute.";
}
