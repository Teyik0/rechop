import type { UnwrapSchema } from "elysia";
import { t as base } from "elysia";
import type { TObjectOptions, TProperties, TSchema } from "typebox";
import { Errors } from "typebox/value";

import type { UploadError } from "../lib/images";
import "../lib/validation";
import { InvalidImage, UploadFailed } from "./errors";

export const WORD = "[\\p{Ll}\\p{Lo}][\\p{Ll}\\p{Lo}\\p{Lm}\\p{M}]*";
const WORD_OR_NUMBER =
  "[\\p{Ll}\\p{Lo}\\p{Nd}][\\p{Ll}\\p{Lo}\\p{Lm}\\p{M}\\p{Nd}]*";

export const nameLowerPattern = base.String({
  pattern: `^${WORD}(?: ${WORD})*$`,
  minLength: 3,
  maxLength: 100,
  error: "Use 3 to 100 lowercase letters, with single spaces between words.",
});

export const nameLowerPatternWithNumber = base.String({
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
export const TAKE_MAX = 100;
export const MAX_FILTER_VALUES = 100;
export const skip = base.Optional(
  base.Integer({ default: 0, minimum: 0, maximum: SKIP_MAX }),
);
export const take = (fallback: number, maximum = TAKE_MAX) =>
  base.Optional(base.Integer({ default: fallback, minimum: 1, maximum }));

export const uuid = base.String({
  format: "uuid",
  pattern: "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$",
});
export type uuid = UnwrapSchema<typeof uuid>;

export const uuidGuard = base.Object({ id: uuid });
export type uuidGuard = UnwrapSchema<typeof uuidGuard>;

const conjunction = new Intl.ListFormat("en-GB", { type: "conjunction" });

export const repeated = <T>(items: T[]) => {
  const seen = new Set<T>();
  return items.find((item) => seen.size === seen.add(item).size);
};

export const fieldHint = (key: string, names: string[]) =>
  names.length === 1
    ? `Send ${key} with ${names[0]}.`
    : `Send ${key} with at least one of ${names.join(", ")}.`;

export const someField = (key: string, names: string[]) => (item: object) =>
  Object.keys(item).length > 1 ? "" : fieldHint(key, names);

const ObjectClosed = <T extends TProperties>(
  properties: T,
  options?: TObjectOptions,
) => base.Object(properties, { ...options, additionalProperties: false });

const Edit = <T extends TProperties>(fields: T) => {
  const names = Object.keys(fields);
  const empty = someField("id", names);
  return base.Refine(
    ObjectClosed(
      { id: uuid, ...fields },
      { description: fieldHint("id", names) },
    ),
    (item: object) => !empty(item),
    empty,
  );
};

type ArrayOptions = NonNullable<Parameters<typeof base.Array>[1]> & {
  maxItems: number;
};

const ArrayBounded = <T extends TSchema>(items: T, options: ArrayOptions) =>
  base.Array(items, options);

const ArrayUnbounded = <T extends TSchema>(
  items: T,
  options?: Parameters<typeof base.Array>[1],
) => base.Array(items, options);

const OptionalArray = <T extends TSchema>(item: T, max: number) =>
  base.Optional(ArrayBounded(item, { maxItems: max }));

const Operations = <T extends TProperties>(
  properties: T,
  problem: (sent: object) => string,
  description: string,
) =>
  base.Refine(
    ObjectClosed(properties, { description }),
    (sent: object) => !problem(sent),
    problem,
  );

type IdOperations = Record<string, (string | { id?: string })[]>;

const repeatedId = (sent: IdOperations) =>
  repeated(
    Object.entries(sent).flatMap(([name, items]) =>
      name === "create"
        ? []
        : items.map((item) => (typeof item === "string" ? item : item.id)),
    ),
  );

const IdOperations = <T extends TProperties>(
  label: string,
  properties: T,
  rule = "",
) => {
  const targets = conjunction.format(
    Object.keys(properties).filter((name) => name !== "create"),
  );
  return Operations(
    properties,
    (sent) => {
      const twice = repeatedId(sent as IdOperations);
      return twice
        ? `${label} ${twice} is sent more than once across ${targets}: send it once.`
        : "";
    },
    `Each ${label.toLowerCase()} id at most once across ${targets}.${rule && ` ${rule}`}`,
  );
};

const CrudOperations = <C extends TSchema, U extends TSchema>(
  label: string,
  create: C,
  update: U,
  max = 100,
  rule = "",
) =>
  IdOperations(
    label,
    {
      create: OptionalArray(create, max),
      update: OptionalArray(update, max),
      delete: OptionalArray(uuid, max),
    },
    rule,
  );

export interface References {
  add?: string[];
  remove?: string[];
}

const References = (label: string, max = 100) =>
  Operations(
    { add: OptionalArray(uuid, max), remove: OptionalArray(uuid, max) },
    (sent) => {
      const { add = [], remove = [] } = sent as References;
      const twice = repeated([...add, ...remove]);
      return twice
        ? `${label} ${twice} is sent more than once across add and remove: send it once.`
        : "";
    },
    `Each ${label.toLowerCase()} id at most once across add and remove.`,
  );

export const t = {
  ...base,
  Array: ArrayBounded,
  ArrayUnbounded,
  ObjectClosed,
  Edit,
  OptionalArray,
  Operations,
  IdOperations,
  CrudOperations,
  References,
};

export const referenced = ({ add = [], remove = [] }: References = {}) => [
  ...add,
  ...remove,
];

/** The `version` the client last read, to reject stale writes. */
export const versionHeaders = base.Object({
  "x-version": base.Integer({ minimum: 1, maximum: 2_147_483_647 }),
});
export interface ExpectedVersion {
  expectedVersion: number;
}

export const imageKey = base.String({ minLength: 1 });
export const imageUrl = base.String({
  format: "url",
  pattern: "^https://",
});

export const uploadFileErrStatus = (error: UploadError | null) =>
  error === "INVALID_IMAGE" ? new InvalidImage() : new UploadFailed();

export const imageResult = ObjectClosed({
  id: uuid,
  position: base.Integer({ minimum: 0 }),
  keyThumb: imageKey,
  keyMedium: imageKey,
  keyLarge: imageKey,
  urlThumb: imageUrl,
  urlMedium: imageUrl,
  urlLarge: imageUrl,
  createdAt: base.Date(),
  updatedAt: base.Date(),
});
export type ImageResult = UnwrapSchema<typeof imageResult>;

const schemaAt = (root: unknown, pointer: string) =>
  pointer
    .split("/")
    .slice(1)
    .reduce<unknown>(
      (node, key) =>
        node && typeof node === "object"
          ? (node as Record<string, unknown>)[
              key.replaceAll("~1", "/").replaceAll("~0", "~")
            ]
          : undefined,
      root,
    );

const kindOf = (value: unknown) =>
  value && typeof value === "object" && "kind" in value
    ? value.kind
    : undefined;

const propertyOf = (instancePath: string) =>
  instancePath
    .split("/")
    .slice(1)
    .reduce((property, key) => {
      if (key !== "" && Number.isInteger(Number(key))) {
        return `${property}[${key}]`;
      }
      return property ? `${property}.${key}` : key;
    }, "") || "root";

export const kindUnion = <const T extends TSchema[]>(
  branches: [...T],
  kinds: { [K in keyof T]: string },
) =>
  base.Union(branches, {
    error: ({ on, value, errors = [] }) => {
      const branch =
        branches[Math.max(kinds.indexOf(kindOf(value) as string), 0)];
      const scoped = branch ? Errors(branch, value) : [];
      const [issue] = scoped.length ? scoped : errors;
      if (!issue) {
        return;
      }
      const node = scoped.length
        ? schemaAt(branch, issue.schemaPath)
        : undefined;
      const custom =
        node && typeof node === "object" && "error" in node
          ? node.error
          : undefined;
      return {
        type: "validation",
        code: "validation",
        title: "Validation Error",
        status: 422,
        detail: typeof custom === "string" ? custom : issue.message,
        on,
        property: propertyOf(issue.instancePath),
        errors: scoped.length ? scoped : errors,
      };
    },
  });
