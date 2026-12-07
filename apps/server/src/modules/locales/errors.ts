import { HTTPError } from "elysia";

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

export class LocaleIncomplete extends HTTPError.id(
  "LOCALE_INCOMPLETE",
  "Conflict",
) {
  constructor(missing: Record<string, number>) {
    super(
      `Translate everything before enabling this language. Missing: ${Object.entries(
        missing,
      )
        .map(([kind, count]) => `${count} ${kind}`)
        .join(", ")}.`,
    );
  }
}

export class TranslationMissing extends HTTPError.id(
  "TRANSLATION_MISSING",
  "Unprocessable Content",
) {
  constructor(locale: string) {
    super(
      `Add the "${locale}" translation: every enabled language must be translated.`,
    );
  }
}

export class TranslationRequired extends HTTPError.id(
  "TRANSLATION_REQUIRED",
  "Conflict",
) {
  constructor(locale: string) {
    super(
      `The "${locale}" translation cannot be removed while this language is enabled.`,
    );
  }
}

export class TranslationExists extends HTTPError.id(
  "TRANSLATION_ALREADY_EXISTS",
  "Conflict",
) {
  constructor(owner: string, locale: string) {
    super(
      `${owner} already has a "${locale}" translation. Send it under update to change it.`,
    );
  }
}

export class TranslationNotFound extends HTTPError.id(
  "TRANSLATION_NOT_FOUND",
  "Not Found",
) {
  constructor(owner: string, locale: string) {
    super(
      `${owner} has no "${locale}" translation to update or delete. Send it under create to add it.`,
    );
  }
}
