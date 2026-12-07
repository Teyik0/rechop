import type * as LocaleModel from "@spice-world/server/modules/locales/model";
import { localeEntries } from "@spice-world/server/modules/locales/model";
import { defaultLocaleOf } from "@spice-world/server/modules/locales/resolve";
import { focusFirstError } from "@spice-world/ui/components/form";
import {
  ToggleGroup,
  ToggleGroupItem,
} from "@spice-world/ui/components/toggle-group";
import { createContext, use, useState } from "react";
import { flushSync } from "react-dom";

type Locale = LocaleModel.localeResult;
type Code = LocaleModel.languageCode;
export type Texts<T> = { [code in Code]?: T };

const names = new Intl.DisplayNames(["en"], { type: "language" });

export const languageName = (code: string) => names.of(code) ?? code;

export const LocalesContext = createContext<Locale[]>([]);

const blank = (text: unknown): boolean =>
  typeof text === "string"
    ? text.trim() === ""
    : Object.values(text as object).every(blank);

export function nameEdits(before: Texts<string>, after: Texts<string>) {
  const create = localeEntries(after).flatMap(([locale, name]) =>
    before[locale] === undefined ? [{ locale, name }] : [],
  );
  const update = localeEntries(after).flatMap(([locale, name]) =>
    before[locale] === undefined || before[locale] === name
      ? []
      : [{ locale, name }],
  );
  const removed = localeEntries(before).flatMap(([locale]) =>
    after[locale] === undefined ? [locale] : [],
  );
  if (create.length) {
    return {
      create,
      ...(update.length && { update }),
      ...(removed.length && { delete: removed }),
    };
  }
  if (update.length) {
    return { update, ...(removed.length && { delete: removed }) };
  }
  return removed.length ? { delete: removed } : undefined;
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
    inDefault: (text: Texts<string>) => text[locale] ?? "",
    draftOf: <T,>(empty: T, saved: Texts<T> = {}) => {
      const draft: Texts<T> = {};
      for (const { code, enabled } of locales) {
        const text = saved[code];
        if (enabled || text !== undefined) {
          draft[code] = text ?? empty;
        }
      }
      return draft;
    },
    withText: <T,>(texts: Texts<T>, code: Code, text: T): Texts<T> => {
      const enabled = locales.some(
        (language) => language.code === code && language.enabled,
      );
      const { [code]: _, ...others } = texts;
      return enabled || !blank(text) ? { ...others, [code]: text } : others;
    },
  };
}

type FieldMetas = Record<string, { isValid: boolean } | undefined>;

const FIELD_LANGUAGE =
  /(?:^|\.)(?:name|translations)\.(?<keyed>[a-z]{2})(?:\.|$)|\.values\[\d+\]\.(?<listed>[a-z]{2})$/u;

const languageOfField = (name: string, locales: Locale[]) => {
  const { keyed, listed } = FIELD_LANGUAGE.exec(name)?.groups ?? {};
  return locales.find(({ code }) => code === (keyed ?? listed))?.code;
};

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
  onChange: (code: Code) => void;
  value: Code;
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
      onValueChange={([picked]) => {
        const language = locales.find(({ code }) => code === picked);
        if (language) {
          onChange(language.code);
        }
      }}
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
