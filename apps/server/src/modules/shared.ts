import type { UnwrapSchema } from "elysia";
import { t as base } from "elysia";
import type { TObjectOptions, TProperties, TSchema } from "typebox";

import "../lib/validation";

export const SECRET_DATA = { "x-secret": true } as const;

const NAME_WORD =
  "[\\p{Ll}\\p{Lo}\\p{Nd}][\\p{Ll}\\p{Lo}\\p{Lm}\\p{M}\\p{Nd}'.-]*";

export const nameRule = (refused = "") => ({
  pattern: `^${refused}${NAME_WORD}(?: ${NAME_WORD})*$`,
  minLength: 2,
  maxLength: 100,
});

export const NAME_ERROR =
  "Use 2 to 100 lowercase letters, digits, hyphens, dots and straight apostrophes ('), with single spaces between words. Each word starts with a letter or a digit.";

export const catalogName = base.String({ ...nameRule(), error: NAME_ERROR });

const LIKE_WILDCARDS = /[\\%_]/gu;
const APOSTROPHES = /['’]/gu;
export const likePattern = (term: string) =>
  `%${term.replace(LIKE_WILDCARDS, "\\$&").replace(APOSTROPHES, "_")}%`;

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

export const UUID_PATTERN =
  "^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$";
export const uuid = base.String({ format: "uuid", pattern: UUID_PATTERN });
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

const References = <I extends TSchema = typeof uuid>(
  label: string,
  max = 100,
  item: I = uuid as unknown as I,
) =>
  Operations(
    { add: OptionalArray(item, max), remove: OptionalArray(item, max) },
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

export const MAX_FILES_BYTES = 90_000_000;
export const imageFile = base.File({ type: "image/*", maxSize: "7m" });
export const imageLink = base.String({
  format: "url",
  pattern: "^https://",
  maxLength: 2048,
  description:
    "Public https address of the image, up to 7 MB, readable without signing in. The server downloads it and keeps its own copy.",
  error: "Use a public https address.",
});

export interface ImageSource {
  file?: File;
  url?: string;
}

export const inSequence = (images: { position: number }[]) =>
  images
    .map(({ position }) => position)
    .toSorted((a, b) => a - b)
    .every((position, index) => position === index);

export const oneSource = ({ file, url }: ImageSource) => !(file && url);
export const oneSourceMessage = () => "Send the image as file or url, not both";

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
