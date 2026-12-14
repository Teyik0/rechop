import { HTTPError } from "elysia";

import { unresolved } from "../errors";

export class PriceNotFound extends unresolved("PRICE_NOT_FOUND") {
  constructor(variantId: string, storeIds: string[]) {
    super(
      "prices",
      `Variant ${variantId} has no price in store ${storeIds.join(", ")} to update or delete. Send it under create to add it.`,
      { ids: [variantId, ...storeIds] },
    );
  }
}

export class PriceExists extends HTTPError.id(
  "PRICE_ALREADY_EXISTS",
  "Conflict",
) {
  readonly ids: string[];

  constructor(variantId: string, storeIds: string[]) {
    super(
      `Variant ${variantId} already has a price in store ${storeIds.join(", ")}. Send it under update to change it.`,
    );
    this.ids = [variantId, ...storeIds];
  }

  override extension() {
    return { field: "prices", ids: this.ids };
  }
}

export class SharedPriceConflict extends unresolved("SHARED_PRICE_CONFLICT") {
  constructor(storeIds: string[]) {
    super(
      "prices",
      `Stores ${storeIds.join(", ")} share their prices: a variant has one price in all of them. Send the same change for each, or only one of them.`,
      { ids: storeIds },
    );
  }
}
