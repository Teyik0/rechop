import { HTTPError } from "elysia";

import { unresolved } from "../errors";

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
