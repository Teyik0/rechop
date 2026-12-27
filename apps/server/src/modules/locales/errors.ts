import { HTTPError } from "elysia";

import { unresolved } from "../errors";
import type { languageCode } from "./model";

const quoted = (codes: string[]) => codes.map((code) => `"${code}"`).join(", ");

export interface Translated {
  field: string;
  id?: string;
  owner: string;
}

export class LocaleNotFound extends HTTPError.id(
  "LOCALE_NOT_FOUND",
  "Not Found",
) {
  override readonly detail = "This language does not exist";
}

export class LocaleNotAvailable extends HTTPError.id(
  "LOCALE_NOT_AVAILABLE",
  "Not Found",
) {
  override readonly detail = "This language is not available";
}

export class LocaleCodeTaken extends HTTPError.id(
  "LOCALE_ALREADY_EXISTS",
  "Conflict",
) {
  static readonly constraints = ["23505:Locale_pkey"];
  override readonly detail = "This language already exists";
}

export class LocaleIsDefault extends HTTPError.id(
  "LOCALE_IS_DEFAULT",
  "Conflict",
) {
  override readonly detail =
    "The default language cannot be disabled. Make another language the default first.";
}

export class LocaleDisabled extends HTTPError.id(
  "LOCALE_DISABLED",
  "Conflict",
) {
  override readonly detail =
    "Only an enabled language can become the default. Enable it first.";
}

export class LocaleLive extends HTTPError.id("LOCALE_LIVE", "Conflict") {
  override readonly detail =
    "A live language cannot be removed. Take it offline first.";
}

export class LocaleInUse extends HTTPError.id("LOCALE_IN_USE", "Conflict") {
  static readonly constraints = ["23001:Order_locale_fkey"];
  override readonly detail =
    "Orders were placed in this language: it cannot be removed.";
}

export class LocaleServed extends HTTPError.id("LOCALE_SERVED", "Conflict") {
  static readonly constraints = ["23503:StoreLocale_locale_fkey"];
  override readonly detail =
    "A store serves this language: remove it from every store before taking it offline.";
}

export class LocaleIncomplete extends HTTPError.id(
  "LOCALE_INCOMPLETE",
  "Conflict",
) {
  readonly missing: Record<string, number>;

  constructor(missing: Record<string, number>) {
    super(
      `Translate everything before enabling this language. Missing: ${Object.entries(
        missing,
      )
        .map(([kind, count]) => `${count} ${kind}`)
        .join(", ")}.`,
    );
    this.missing = missing;
  }

  override extension() {
    return { missing: this.missing };
  }
}

export class TranslationLocaleNotFound extends unresolved(
  "TRANSLATION_LOCALE_NOT_FOUND",
) {
  constructor(field: string, locales: languageCode[]) {
    super(
      field,
      `This store has no ${quoted(locales)} language. Use a code from list_languages, or add the language with add_language first.`,
      { locales },
    );
  }
}

export class TranslationMissing extends unresolved("TRANSLATION_MISSING") {
  constructor(field: string, locales: languageCode[]) {
    super(
      field,
      `Add the ${quoted(locales)} translation: every enabled language must be translated.`,
      { locales },
    );
  }
}

export class TranslationNotFound extends unresolved("TRANSLATION_NOT_FOUND") {
  constructor({ field, id, owner }: Translated, locales: languageCode[]) {
    super(
      field,
      `${owner} has no ${quoted(locales)} translation to update or delete. Send it under create to add it.`,
      { locales, ...(id && { ids: [id] }) },
    );
  }
}

export class TranslationRequired extends HTTPError.id(
  "TRANSLATION_REQUIRED",
  "Conflict",
) {
  readonly field: string;
  readonly locales: languageCode[];

  constructor(field: string, locales: languageCode[]) {
    super(
      `The ${quoted(locales)} translation cannot be removed while this language is enabled.`,
    );
    this.field = field;
    this.locales = locales;
  }

  override extension() {
    return { field: this.field, locales: this.locales };
  }
}

export class TranslationExists extends HTTPError.id(
  "TRANSLATION_ALREADY_EXISTS",
  "Conflict",
) {
  readonly field: string;
  readonly locales: languageCode[];

  constructor({ field, owner }: Translated, locales: languageCode[]) {
    super(
      `${owner} already has a ${quoted(locales)} translation. Send it under update to change it.`,
    );
    this.field = field;
    this.locales = locales;
  }

  override extension() {
    return { field: this.field, locales: this.locales };
  }
}
