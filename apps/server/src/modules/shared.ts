import type { UnwrapSchema } from "elysia";
import { t } from "elysia";
import type { TProperties, TSchema } from "typebox";

import type { UploadError } from "../lib/images";
import { InvalidImage, UploadFailed } from "./errors";

export const WORD = "[\\p{Ll}\\p{Lo}][\\p{Ll}\\p{Lo}\\p{Lm}\\p{M}]*";
const WORD_OR_NUMBER =
  "[\\p{Ll}\\p{Lo}\\p{Nd}][\\p{Ll}\\p{Lo}\\p{Lm}\\p{M}\\p{Nd}]*";

export const nameLowerPattern = t.String({
  pattern: `^${WORD}(?: ${WORD})*$`,
  minLength: 3,
  maxLength: 100,
  error: "Use 3 to 100 lowercase letters, with single spaces between words.",
});

export const nameLowerPatternWithNumber = t.String({
  pattern: `^${WORD_OR_NUMBER}(?: ${WORD_OR_NUMBER})*$`,
  minLength: 3,
  maxLength: 100,
  error:
    "Use 3 to 100 lowercase letters or digits, with single spaces between words.",
});

const LIKE_WILDCARDS = /[\\%_]/gu;
export const likePattern = (term: string) =>
  `%${term.replace(LIKE_WILDCARDS, "\\$&")}%`;

/** Bounds for array inputs: keeps bulk inserts under the Postgres parameter limit. */
export const MAX_ATTRIBUTES = 50;
export const MAX_ATTRIBUTE_VALUES = 100;

export const SKIP_MAX = 10_000;
export const skip = t.Optional(
  t.Integer({ default: 0, minimum: 0, maximum: SKIP_MAX }),
);
export const take = (fallback: number, maximum = 100) =>
  t.Optional(t.Integer({ default: fallback, minimum: 1, maximum }));

export const uuid = t.String({
  format: "uuid",
  pattern: "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$",
});
export type uuid = UnwrapSchema<typeof uuid>;

export const uuidGuard = t.Object({ id: uuid });
export type uuidGuard = UnwrapSchema<typeof uuidGuard>;

const unknownKeys = (value: object, names: string[]) =>
  Object.keys(value).filter((key) => !names.includes(key));

const conjunction = new Intl.ListFormat("en-GB", { type: "conjunction" });

export const repeated = <T>(items: T[]) => {
  const seen = new Set<T>();
  return items.find((item) => seen.size === seen.add(item).size);
};

export const closed = <T extends TProperties>(label: string, properties: T) => {
  const names = Object.keys(properties);
  return t.Refine(
    t.Object(properties, { additionalProperties: true }),
    (value: object) => unknownKeys(value, names).length === 0,
    (value: object) =>
      `${label} has no ${unknownKeys(value, names).join(", ")}. It takes ${names.join(", ")}.`,
  );
};

export const keyedProblem =
  (label: string, key: string, names: string[]) => (item: object) => {
    const extra = unknownKeys(item, [key, ...names]);
    if (extra.length) {
      return `${label} has no ${extra.join(", ")}. Send ${key} with ${names.join(", ")}.`;
    }
    return Object.keys(item).length > 1
      ? ""
      : `Send ${key} with at least one of ${names.join(", ")}.`;
  };

export const edit = <T extends TProperties>(label: string, fields: T) => {
  const problem = keyedProblem(label, "id", Object.keys(fields));
  return t.Refine(
    t.Object({ id: uuid, ...fields }, { additionalProperties: true }),
    (item: object) => !problem(item),
    problem,
  );
};

export const listOf = <T extends TSchema>(item: T, max: number) =>
  t.Optional(t.Array(item, { maxItems: max }));

export const operationsOf = <T extends TProperties>(
  label: string,
  properties: T,
  problem: (sent: object) => string,
) => {
  const names = Object.keys(properties);
  const misuse = (sent: object) => {
    const extra = unknownKeys(sent, names);
    return extra.length
      ? `${label} take only ${conjunction.format(names)}, not ${extra.join(", ")}.`
      : problem(sent);
  };
  return t.Refine(
    t.Object(properties, { additionalProperties: true }),
    (sent: object) => !misuse(sent),
    misuse,
  );
};

type IdOperations = Record<string, (string | { id?: string })[]>;

const repeatedId = (sent: IdOperations) =>
  repeated(
    Object.entries(sent).flatMap(([name, items]) =>
      name === "create"
        ? []
        : items.map((item) => (typeof item === "string" ? item : item.id)),
    ),
  );

export const idOperations = <T extends TProperties>(
  label: string,
  properties: T,
) => {
  const targets = conjunction.format(
    Object.keys(properties).filter((name) => name !== "create"),
  );
  return operationsOf(`${label} operations`, properties, (sent) => {
    const twice = repeatedId(sent as IdOperations);
    return twice
      ? `${label} ${twice} is sent more than once across ${targets}: send it once.`
      : "";
  });
};

export const operations = <C extends TSchema, U extends TSchema>(
  label: string,
  create: C,
  update: U,
  max = 100,
) =>
  idOperations(label, {
    create: listOf(create, max),
    update: listOf(update, max),
    delete: listOf(uuid, max),
  });

export interface References {
  add?: string[];
  remove?: string[];
}

export const references = (label: string, max = 100) =>
  operationsOf(
    `${label} references`,
    { add: listOf(uuid, max), remove: listOf(uuid, max) },
    (sent) => {
      const { add = [], remove = [] } = sent as References;
      const twice = repeated([...add, ...remove]);
      return twice
        ? `${label} ${twice} is sent more than once across add and remove: send it once.`
        : "";
    },
  );

export const referenced = ({ add = [], remove = [] }: References = {}) => [
  ...add,
  ...remove,
];

/** The `version` the client last read, to reject stale writes. */
export const versionHeaders = t.Object({
  "x-version": t.Integer({ minimum: 1, maximum: 2_147_483_647 }),
});
export interface ExpectedVersion {
  expectedVersion: number;
}

export const imageKey = t.String({ minLength: 1 });
export const imageUrl = t.String({
  format: "url",
  pattern: "^https://",
});

export const uploadFileErrStatus = (error: UploadError | null) =>
  error === "INVALID_IMAGE" ? new InvalidImage() : new UploadFailed();

export const imageResult = t.Object(
  {
    id: uuid,
    position: t.Integer({ minimum: 0 }),
    keyThumb: imageKey,
    keyMedium: imageKey,
    keyLarge: imageKey,
    urlThumb: imageUrl,
    urlMedium: imageUrl,
    urlLarge: imageUrl,
    createdAt: t.Date(),
    updatedAt: t.Date(),
  },
  { additionalProperties: false },
);
export type ImageResult = UnwrapSchema<typeof imageResult>;
