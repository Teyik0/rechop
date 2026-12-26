import { HTTPError } from "elysia";

import { unresolved } from "../errors";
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
  SELLER:
    "its merchant has not said yet which business sells, or it is one overseas that charges VAT, which Rechop does not compute",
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

export class LegalTextNotFound extends HTTPError.id(
  "LEGAL_TEXT_NOT_FOUND",
  "Not Found",
) {
  override readonly detail = "This legal text does not exist";
}

export class LegalTextLocaleUnknown extends unresolved(
  "LEGAL_TEXT_LOCALE_UNKNOWN",
) {
  constructor(locale: string) {
    super(
      "locale",
      `The merchant has no language ${locale}: add it first on Settings > Organization.`,
      { locales: [locale] },
    );
  }
}

export class TermsChanged extends HTTPError.id("TERMS_CHANGED", "Conflict") {
  readonly termsId: string;

  constructor(termsId: string) {
    super(
      "These are not the terms of this store in this language today, so nothing was ordered: show the customer the current ones (get_legal), then send their id as termsId once the customer accepts them.",
    );
    this.termsId = termsId;
  }

  override extension() {
    return { termsId: this.termsId };
  }
}
