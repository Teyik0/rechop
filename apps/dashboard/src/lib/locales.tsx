import type * as LocaleModel from "@spice-world/server/modules/locales/model";
import { focusFirstError } from "@spice-world/ui/components/form";
import {
  ToggleGroup,
  ToggleGroupItem,
} from "@spice-world/ui/components/toggle-group";
import { createContext, use, useState } from "react";
import { flushSync } from "react-dom";

type Locale = LocaleModel.localeResult;

const names = new Intl.DisplayNames(["en"], { type: "language" });

export const languageName = (code: string) => names.of(code) ?? code;

export const defaultLocaleOf = (locales: Locale[]) => {
  const defaultLocale = locales.find(({ isDefault }) => isDefault);
  if (!defaultLocale) {
    throw new Error("The store has no default language.");
  }
  return defaultLocale.code;
};

export const LocalesContext = createContext<Locale[]>([]);

const blank = (text: unknown): boolean =>
  typeof text === "string"
    ? text.trim() === ""
    : Object.values(text as object).every(blank);

export const same = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);

export function textChanges<T>(
  before: Record<string, T>,
  after: Record<string, T>,
) {
  const changes: Record<string, T | null> = Object.fromEntries([
    ...Object.entries(after).filter(
      ([code, text]) => !same(text, before[code]),
    ),
    ...Object.keys(before)
      .filter((code) => !(code in after))
      .map((code) => [code, null]),
  ]);
  return Object.keys(changes).length ? changes : undefined;
}

export function useLocales() {
  const locales = use(LocalesContext);
  const locale = defaultLocaleOf(locales);
  return {
    locale,
    locales: locales.toSorted(
      (a, b) =>
        Number(b.isDefault) - Number(a.isDefault) ||
        Number(b.enabled) - Number(a.enabled),
    ),
    inDefault: (text: Record<string, string>) => text[locale] ?? "",
    draftOf: <T,>(empty: T, saved: Record<string, T> = {}) =>
      Object.fromEntries(
        locales.flatMap(({ code, enabled }) =>
          enabled || code in saved ? [[code, saved[code] ?? empty]] : [],
        ),
      ),
    withText: <T,>(texts: Record<string, T>, code: string, text: T) => {
      const { [code]: _, ...others } = texts;
      const enabled = locales.some(
        (language) => language.code === code && language.enabled,
      );
      return enabled || !blank(text) ? { ...others, [code]: text } : others;
    },
  };
}

type FieldMetas = Record<string, { isValid: boolean } | undefined>;

const FIELD_PATH_SEPARATOR = /[.[\]]/u;

const languageOfField = (name: string, locales: Locale[]) =>
  name
    .split(FIELD_PATH_SEPARATOR)
    .find((part) => locales.some(({ code }) => code === part));

const failingField = (fieldMeta: FieldMetas) =>
  Object.entries(fieldMeta).find(([, meta]) => meta && !meta.isValid)?.[0];

export function useShownLanguage() {
  const { locale, locales } = useLocales();
  const [shown, setShown] = useState(locale);
  return {
    shown,
    setShown,
    showFirstError: (submit: Parameters<typeof focusFirstError>[0]) => {
      const failing = failingField(submit.formApi.state.fieldMeta);
      const code = failing && (languageOfField(failing, locales) ?? locale);
      if (code) {
        flushSync(() => setShown(code));
      }
      focusFirstError(submit);
    },
  };
}

export function LanguageSwitch({
  fieldMeta,
  onChange,
  value,
}: {
  fieldMeta: FieldMetas;
  onChange: (code: string) => void;
  value: string;
}) {
  const { locales } = useLocales();
  if (locales.length < 2) {
    return null;
  }
  const failing = new Set(
    Object.entries(fieldMeta).flatMap(([name, meta]) =>
      meta && !meta.isValid ? [languageOfField(name, locales)] : [],
    ),
  );
  return (
    <ToggleGroup
      aria-label="Language"
      className="bg-muted p-0.5"
      onValueChange={([code]) => code && onChange(code)}
      spacing={0.5}
      value={[value]}
    >
      {locales.map((language) => {
        const failed = failing.has(language.code);
        const note =
          (failed && "needs fixing") || (!language.enabled && "not live");
        const described = note
          ? `${languageName(language.code)}, ${note}`
          : languageName(language.code);
        return (
          <ToggleGroupItem
            aria-label={described}
            className="text-muted-foreground aria-pressed:bg-background aria-pressed:text-foreground h-6 min-w-9 gap-1 px-2 font-mono text-xs uppercase aria-pressed:shadow-xs"
            key={language.code}
            title={described}
            value={language.code}
          >
            {language.code}
            {note ? (
              <span
                aria-hidden="true"
                className={
                  failed
                    ? "bg-destructive size-1.5 rounded-full"
                    : "border-muted-foreground size-1.5 rounded-full border"
                }
              />
            ) : null}
          </ToggleGroupItem>
        );
      })}
    </ToggleGroup>
  );
}
