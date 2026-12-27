import type { UnwrapSchema } from "elysia";

import { localeCode } from "../locales/model";
import { FRENCH_VAT_AREA } from "../orders/constants";
import { t, uuid } from "../shared";
import {
  LEGAL_FORMS,
  LEGAL_TEXT_KINDS,
  MAX_LEGAL_TEXT,
  PRINTED,
} from "./constants";

export const kind = t.UnionEnum(LEGAL_TEXT_KINDS, {
  description:
    "TERMS: the terms of sale a customer accepts before they pay. PRIVACY: the privacy policy.",
});
export type kind = UnwrapSchema<typeof kind>;

const WRITTEN =
  "Plain text: an empty line starts a new paragraph, and a line that starts with ## is a heading.";

export const text = t.String({
  pattern: `^(?=\\s*\\S)(?![\\s\\S]*\\S{300})[${PRINTED}]*$`,
  maxLength: MAX_LEGAL_TEXT,
  description: WRITTEN,
  error:
    "Write up to 50,000 characters, in Latin, Greek, Cyrillic or Armenian letters, without emoji nor a word of 300 characters: the PDF joined to the order emails prints nothing else.",
});

const storedText = t.String({ description: WRITTEN });

const legalText = {
  id: uuid,
  kind,
  locale: localeCode,
  version: t.Integer({
    description: "Counted from 1 for each text and language.",
  }),
  createdAt: t.Date({ description: "When this version was published." }),
};

export const legalTextResult = t.ObjectClosed({
  ...legalText,
  text: storedText,
});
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
  text: storedText,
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

type Line = (
  maxLength: number,
  error: string,
  description?: string,
) => ReturnType<typeof t.String>;

const typed: Line = (maxLength, error, description) =>
  t.String({
    pattern: `^(?=\\s*\\S)[${PRINTED}]*$`,
    maxLength,
    error: `${error} Latin letters only, without emoji.`,
    description,
  });

const stored: Line = (_maxLength, _error, description) =>
  t.String({ description });

const passesLuhn = (digits: string) =>
  [...digits].toReversed().reduce((sum, digit, index) => {
    const doubled = Number(digit) * (index % 2 === 0 ? 1 : 2);
    return sum + (doubled > 9 ? doubled - 9 : doubled);
  }, 0) %
    10 ===
  0;

export const vatNumberOf = (digits: string) => {
  const key = (12 + 3 * (Number(digits) % 97)) % 97;
  return `FR${String(key).padStart(2, "0")}${digits}`;
};

const NO_SIREN =
  "This SIREN does not exist: check its 9 digits, without spaces.";

const sirenDigits = t.String({
  pattern: "^\\d{9}$",
  description: "The SIREN of the business: 9 digits, without spaces.",
  error: NO_SIREN,
});

export const siren = t.Refine(
  sirenDigits,
  (digits: string) => Number(digits) > 0 && passesLuhn(digits),
  () => NO_SIREN,
);

const addressOf = (line: Line) =>
  t.ObjectClosed(
    {
      line1: line(200, "Enter the street and its number."),
      line2: t.Optional(line(200, "Use up to 200 characters.")),
      postalCode: t.String({
        pattern: "^\\d{5}$",
        error: "Enter a French postal code, 5 digits.",
      }),
      city: line(100, "Enter the city."),
    },
    { description: "The registered address of the business, in France." },
  );
export const address = addressOf(typed);
export type address = UnwrapSchema<typeof address>;

const website = t.String({
  format: "url",
  pattern: "^https?://",
  maxLength: 250,
  error:
    "Enter the address of its website, starting with https://, up to 250 characters.",
});

const mediatorOf = (line: Line, url: typeof website) =>
  t.ObjectClosed(
    {
      name: line(200, "Enter the name of the mediator."),
      url,
    },
    {
      description:
        "The consumer mediator the merchant joined, whom a customer can turn to for free.",
    },
  );
export const mediator = mediatorOf(typed, website);
export type mediator = UnwrapSchema<typeof mediator>;

const identityOf = (line: Line) => ({
  legalName: line(
    200,
    "Enter the name of the business.",
    "The registered name of the company, or the first and last name of a sole trader (EI).",
  ),
  legalForm: t.UnionEnum(LEGAL_FORMS, {
    description: "EI is a sole trader, micro-entreprise included.",
  }),
  shareCapital: t.Nullable(
    t.Integer({
      minimum: 1,
      maximum: 2_147_483_647,
      description: "In whole euros. Null for a sole trader (EI).",
      error: "Enter the share capital in whole euros.",
    }),
  ),
  registry: line(
    100,
    "Enter where the business is registered.",
    "Where the business is registered, such as RCS Lyon, or RNE for a craft or a profession.",
  ),
  vatExempt: t.Boolean({
    description:
      "true: the business charges no VAT (franchise en base, article 293 B of the French tax code). false: it charges VAT, which Rechop takes out of its prices at checkout, at the rate of each product: refused for a business overseas, whose rates it does not know. It applies to the orders placed from then on.",
  }),
  vatNumber: t.Nullable(
    t.String({
      pattern: "^FR\\d{11}$",
      description:
        "The French VAT number, required for a business that charges VAT.",
      error: "Enter a French VAT number, such as FR40303265045.",
    }),
  ),
  address: addressOf(line),
  email: t.String({
    format: "email",
    maxLength: 254,
    error: "Enter an email address.",
  }),
  phone: t.String({
    pattern: "^\\+?(?:[ ().-]*\\d){6,15}$",
    maxLength: 30,
    error: "Enter a phone number.",
  }),
  publisher: line(
    200,
    "Enter the name of a person.",
    "Who answers for what the stores publish (directeur de la publication): the sole trader, or the legal representative of the company.",
  ),
  mediator: mediatorOf(line, line === stored ? t.String() : website),
  packagingId: t.Nullable(
    line(
      50,
      "Use up to 50 characters.",
      "The unique identifier of the packaging scheme (REP emballages), such as FR123456_01ABCD.",
    ),
  ),
});

export const identity = t.ObjectClosed({
  ...identityOf(typed),
  siren: sirenDigits,
});

interface Checked {
  address: { postalCode: string };
  legalForm: (typeof LEGAL_FORMS)[number];
  shareCapital: number | null;
  siren: string;
  vatExempt: boolean;
  vatNumber: string | null;
}

const problemOf = ({
  address: { postalCode },
  legalForm,
  shareCapital,
  siren: number,
  vatExempt,
  vatNumber,
}: Checked) => {
  if ((legalForm === "EI") !== (shareCapital === null)) {
    return legalForm === "EI"
      ? "A sole trader (EI) has no share capital: send null."
      : "Enter the share capital of the company.";
  }
  if (!(vatExempt || vatNumber)) {
    return "A business that charges VAT needs its VAT number.";
  }
  if (!(vatExempt || FRENCH_VAT_AREA.test(postalCode))) {
    return "Rechop computes the VAT of mainland France only: a business overseas that charges VAT cannot sell with it yet.";
  }
  return vatNumber && vatNumber !== vatNumberOf(number)
    ? "This VAT number is not the one of this SIREN."
    : "";
};

export const sellerBody = t.Refine(
  t.ObjectClosed({ ...identity.properties, siren }),
  (sent) => !problemOf(sent),
  problemOf,
);
export type sellerBody = UnwrapSchema<typeof sellerBody>;

export const publicSeller = t.ObjectClosed({
  ...identityOf(stored),
  siren: sirenDigits,
});
export type publicSeller = UnwrapSchema<typeof publicSeller>;

export const seller = t.ObjectClosed({
  id: uuid,
  ...identityOf(stored),
  siren: sirenDigits,
  version: t.Integer({
    description:
      "Counted from 1, and never changed once saved: an order keeps the one that sold it. Send it back as x-version to change the identity.",
  }),
  createdAt: t.Date({
    description:
      "When this version was saved: a text published before may still name the business as it was.",
  }),
});
export type seller = UnwrapSchema<typeof seller>;

export const sellerHeaders = t.Object({
  "x-version": t.Integer({
    minimum: 0,
    maximum: 2_147_483_647,
    description: "The version last read, or 0 to fill it in the first time.",
  }),
});

export const legal = t.ObjectClosed({
  seller: t.Nullable(publicSeller, {
    description:
      "Who sells in this store, to show on its legal notice. Null until the merchant fills it in: the store refuses checkout until then.",
  }),
  terms: t.Nullable(publicText, {
    description:
      "The terms of sale in force in this language: checkout takes their id as termsId, once the customer accepted them. Null until the merchant publishes them: the store refuses checkout in this language until then.",
  }),
  privacy: t.Nullable(publicText, {
    description:
      "The privacy policy in force in this language. Null until the merchant publishes it: the store refuses checkout in this language until then.",
  }),
});
export type legal = UnwrapSchema<typeof legal>;
