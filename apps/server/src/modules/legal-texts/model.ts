import type { UnwrapSchema } from "elysia";

import { localeCode } from "../locales/model";
import { t, uuid } from "../shared";
import { LEGAL_TEXT_KINDS, MAX_LEGAL_TEXT } from "./constants";

export const kind = t.UnionEnum(LEGAL_TEXT_KINDS, {
  description:
    "TERMS: the terms of sale a customer accepts before they pay. PRIVACY: the privacy policy.",
});
export type kind = UnwrapSchema<typeof kind>;

export const text = t.String({
  pattern:
    "^(?=\\s*\\S)(?![\\s\\S]*\\S{200})(?:[^\\p{L}\\p{Nd}\\u0000\\u{10000}-\\u{10FFFF}]|[0-9\\p{Script=Latin}\\p{Script=Greek}\\p{Script=Cyrillic}\\p{Script=Armenian}])*$",
  maxLength: MAX_LEGAL_TEXT,
  description:
    "Plain text: an empty line starts a new paragraph, and a line that starts with ## is a heading.",
  error:
    "Write up to 50,000 characters, in Latin, Greek, Cyrillic or Armenian letters, without emoji nor a word of 200 characters: the PDF joined to the order emails prints nothing else.",
});

const legalText = {
  id: uuid,
  kind,
  locale: localeCode,
  version: t.Integer({
    description: "Counted from 1 for each text and language.",
  }),
  createdAt: t.Date({ description: "When this version was published." }),
};

export const legalTextResult = t.ObjectClosed({ ...legalText, text });
export type legalTextResult = UnwrapSchema<typeof legalTextResult>;

export const listResult = t.ObjectClosed({
  texts: t.ArrayUnbounded(t.ObjectClosed(legalText), {
    description: "The version in force of each text, per language.",
  }),
  missing: t.ArrayUnbounded(t.ObjectClosed({ kind, locale: localeCode }), {
    description:
      "The texts still to publish: a store refuses checkout in a language it serves while one is missing.",
  }),
});
export type listResult = UnwrapSchema<typeof listResult>;

export const publicText = t.ObjectClosed({
  id: uuid,
  version: legalText.version,
  createdAt: legalText.createdAt,
  text,
});
export type publicText = UnwrapSchema<typeof publicText>;

export const publishBody = t.ObjectClosed({
  kind,
  locale: localeCode,
  text,
});
export type publishBody = UnwrapSchema<typeof publishBody>;

export const publishHeaders = t.Object({
  "x-version": t.Integer({
    minimum: 0,
    maximum: 2_147_483_646,
    description:
      "The version in force when the text was read, or 0 to publish it the first time.",
  }),
});
