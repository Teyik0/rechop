export type Language = "fr" | "en";

export const languageOf = (locale: string): Language =>
  locale === "fr" ? "fr" : "en";

type Phrases<Code extends string> = { readonly [Name in Code]: string };

export const phraseOf = <Code extends string>(
  phrases: { readonly [Name in Language]: Phrases<Code> },
  problem: { code?: string; detail?: string } | undefined,
  locale: string,
  overrides?: Partial<Phrases<Code | "UNEXPECTED_ANSWER">>,
): string => {
  const messages: Partial<Record<string, string>> = phrases[languageOf(locale)];
  const own: Partial<Record<string, string>> = overrides ?? {};
  const code = problem?.code;
  return (
    (code !== undefined &&
      Object.hasOwn(messages, code) &&
      ((Object.hasOwn(own, code) && own[code]) || messages[code])) ||
    problem?.detail ||
    own.UNEXPECTED_ANSWER ||
    messages.UNEXPECTED_ANSWER ||
    ""
  );
};
