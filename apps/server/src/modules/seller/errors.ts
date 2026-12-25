import { HTTPError } from "elysia";

import type { MISSING_TO_SELL } from "./constants";

export class SellerNotFound extends HTTPError.id(
  "SELLER_NOT_FOUND",
  "Not Found",
) {
  override readonly detail =
    "The business behind the stores is not filled in yet: an owner does it on Settings > Legal";
}

export class SellerOwnerRequired extends HTTPError.id(
  "SELLER_OWNER_REQUIRED",
  "Forbidden",
) {
  override readonly detail = "Only owners change the legal identity";
}

type Missing = (typeof MISSING_TO_SELL)[number];

const REASONS: Record<Missing, string> = {
  SELLER: "its merchant has not said yet which business sells",
  VAT: "its merchant charges VAT, which Rechop does not compute yet",
  TERMS: "its merchant has published no terms of sale in this language",
  PRIVACY: "its merchant has published no privacy policy in this language",
};

export class StoreNotReady extends HTTPError.id("STORE_NOT_READY", "Conflict") {
  readonly missing: Missing[];

  constructor(missing: Missing[]) {
    super(
      `This store cannot sell yet: ${missing.map((what) => REASONS[what]).join(", and ")}.`,
    );
    this.missing = missing;
  }

  override extension() {
    return { missing: this.missing };
  }
}
