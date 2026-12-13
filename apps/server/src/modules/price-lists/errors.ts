import { HTTPError } from "elysia";

import { unresolved } from "../errors";
import { MAX_PRICE_LISTS } from "./constants";

export class PriceListNotFound extends HTTPError.id(
  "PRICE_LIST_NOT_FOUND",
  "Not Found",
) {
  override readonly detail = "This price list does not exist";
}

export class PriceListNameTaken extends HTTPError.id(
  "PRICE_LIST_NAME_TAKEN",
  "Conflict",
) {
  static readonly constraints = ["23505:PriceList_organizationId_name_key"];
  override readonly detail = "Another price list already has this name";
}

export class PriceListLimit extends HTTPError.id(
  "PRICE_LIST_LIMIT",
  "Conflict",
) {
  static readonly constraints = ["23514:PriceList_limit_check"];
  override readonly detail = `An organization has at most ${MAX_PRICE_LISTS} price lists: delete one it no longer needs first.`;
}

export class PriceListInUse extends HTTPError.id(
  "PRICE_LIST_IN_USE",
  "Conflict",
) {
  static readonly constraints = [
    "23001:Store_priceListId_fkey",
    "23001:Store_currency_fkey",
  ];
  override readonly detail =
    "A store sells at this list's prices: give the store another list first.";
}

export class PriceListSellsPublished extends HTTPError.id(
  "PRICE_LIST_SELLS_PUBLISHED",
  "Conflict",
) {
  readonly count: number;
  readonly ids: string[];

  constructor(count: number, ids: string[]) {
    super(
      `${count} published product(s) have a price above 0 only in this list: price them in another list or unpublish them first.`,
    );
    this.count = count;
    this.ids = ids;
  }

  override extension() {
    return { count: this.count, ids: this.ids };
  }
}

export class PriceListUnknown extends unresolved("PRICE_LIST_NOT_FOUND") {
  static readonly constraints = [
    "23503:Price_priceListId_fkey",
    "23503:Store_priceListId_fkey",
  ];

  constructor(ids?: string[], field = "prices") {
    super(
      field,
      ids
        ? `There is no price list ${ids.join(", ")}. Use price list ids from list_price_lists.`
        : "One or more price lists do not exist. Use price list ids from list_price_lists.",
      { ids },
    );
  }
}

export class PriceNotFound extends unresolved("PRICE_NOT_FOUND") {
  constructor(variantId: string, priceListIds: string[]) {
    super(
      "prices",
      `Variant ${variantId} has no price in list ${priceListIds.join(", ")} to update or delete. Send it under create to add it.`,
      { ids: [variantId, ...priceListIds] },
    );
  }
}

export class PriceExists extends HTTPError.id(
  "PRICE_ALREADY_EXISTS",
  "Conflict",
) {
  readonly ids: string[];

  constructor(variantId: string, priceListIds: string[]) {
    super(
      `Variant ${variantId} already has a price in list ${priceListIds.join(", ")}. Send it under update to change it.`,
    );
    this.ids = [variantId, ...priceListIds];
  }

  override extension() {
    return { field: "prices", ids: this.ids };
  }
}

export class StoreCurrencyMismatch extends HTTPError.id(
  "STORE_CURRENCY_MISMATCH",
  "Conflict",
) {
  static readonly constraints = ["23503:Store_currency_fkey"];
  override readonly detail =
    "A store sells in its price list's currency: pick a list in the store's currency, or send currency with a list in that currency.";
}
