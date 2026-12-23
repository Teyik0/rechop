export const LANGUAGES = ["en", "fr"] as const;

export type Language = (typeof LANGUAGES)[number];

export interface Brand {
  contactEmail?: string | null;
  language: Language;
  name: string;
}

export const PLATFORM = "Rechop";

const isLanguage = (value: string): value is Language =>
  (LANGUAGES as readonly string[]).includes(value);

export function languageOf(accepted?: string | null): Language {
  const ranked = (accepted ?? "")
    .split(",")
    .map((part, index) => {
      const [range = "", ...params] = part.trim().toLowerCase().split(";");
      const weight = params
        .map((param) => param.trim())
        .find((param) => param.startsWith("q="));
      const quality = weight === undefined ? 1 : Number(weight.slice(2));
      return {
        index,
        language: range.split("-")[0] ?? "",
        quality: Number.isNaN(quality) ? 0 : quality,
      };
    })
    .filter(({ quality }) => quality > 0)
    .sort((a, b) => b.quality - a.quality || a.index - b.index);
  return (
    ranked.map(({ language }) => language).find(isLanguage) ?? LANGUAGES[0]
  );
}

const UNSHOWN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}"\\<>]/gu;

export function storeBrandName(name: string) {
  const shown = name.replace(UNSHOWN, " ").replace(/\s+/gu, " ").trim();
  return shown && !shown.toLowerCase().startsWith(PLATFORM.toLowerCase())
    ? shown
    : `${shown} via ${PLATFORM}`.trim();
}

export const brandedSubject = ({ name }: Brand, subject: string) =>
  `${name} - ${subject}`;
