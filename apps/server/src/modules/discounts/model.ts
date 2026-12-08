import type { UnwrapSchema } from "elysia";

import { MAX_PRICE } from "../products/model";
import { skip, t, take, uuid } from "../shared";

export const discountKind = t.Union([
  t.Literal("PERCENT"),
  t.Literal("AMOUNT"),
  t.Literal("FREE_SHIPPING"),
]);
export type discountKind = UnwrapSchema<typeof discountKind>;

export const discountScope = t.Union([t.Literal("ORDER"), t.Literal("ITEMS")]);
export type discountScope = UnwrapSchema<typeof discountScope>;

export const discountState = t.Union([
  t.Literal("live"),
  t.Literal("scheduled"),
  t.Literal("ended"),
  t.Literal("used_up"),
  t.Literal("disabled"),
]);
export type discountState = UnwrapSchema<typeof discountState>;

export const targetType = t.Union([
  t.Literal("product"),
  t.Literal("variant"),
  t.Literal("category"),
  t.Literal("collection"),
  t.Literal("inventory"),
]);
export type targetType = UnwrapSchema<typeof targetType>;

export const discountCode = t.String({
  pattern: "^[A-Z0-9_-]{3,32}$",
  error: "Use 3 to 32 uppercase letters, digits, - or _.",
});

export const REACH_CAP = 10_000;
export const CODES_SHOWN = 500;

const usageLimit = t.Integer({ minimum: 1, maximum: 1_000_000 });

const target = t.Union([
  t.ObjectClosed({ productId: uuid }),
  t.ObjectClosed({ variantId: uuid }),
  t.ObjectClosed({ categoryId: uuid }),
  t.ObjectClosed({ collectionId: uuid }),
  t.ObjectClosed({ inventoryId: uuid }),
]);
export type target = UnwrapSchema<typeof target>;

export const codesBody = t.Union([
  t.ObjectClosed({ code: discountCode, usageLimit: t.Optional(usageLimit) }),
  t.ObjectClosed({
    count: t.Integer({ minimum: 1, maximum: 500 }),
    prefix: t.String({ pattern: "^[A-Z0-9_-]{0,16}$" }),
    length: t.Integer({ minimum: 6, maximum: 16 }),
    usageLimit: t.Optional(usageLimit),
  }),
]);
export type codesBody = UnwrapSchema<typeof codesBody>;

type When = Date | string | number;
interface DiscountRule {
  appliesTo: discountScope;
  endsAt?: When | null;
  kind: discountKind;
  startsAt?: When;
  targets?: target[];
  value?: number | null;
}

const ruleBreak = ({
  kind,
  value,
  appliesTo,
  targets = [],
  startsAt,
  endsAt,
}: DiscountRule) => {
  if (kind === "PERCENT" && !(value && value <= 100)) {
    return "A PERCENT discount needs a value from 1 to 100";
  }
  if (kind === "AMOUNT" && !value) {
    return "An AMOUNT discount needs a value in cents";
  }
  if (kind === "FREE_SHIPPING" && value !== undefined && value !== null) {
    return "A FREE_SHIPPING discount takes no value";
  }
  if ((appliesTo === "ITEMS") !== targets.length > 0) {
    return "ITEMS needs at least one target, ORDER takes none";
  }
  const keys = targets.map((one) => Object.entries(one).join(":"));
  if (new Set(keys).size !== keys.length) {
    return "A target can only appear once";
  }
  if (startsAt && endsAt && new Date(endsAt) <= new Date(startsAt)) {
    return "endsAt must come after startsAt";
  }
  return "";
};

const DISCOUNT_RULES =
  "PERCENT takes a value from 1 to 100, AMOUNT a value in cents, FREE_SHIPPING none. ITEMS needs at least one target, ORDER none; each target once. endsAt comes after startsAt.";

export const ruleFields = {
  name: t.String({
    minLength: 1,
    maxLength: 100,
    pattern: "\\S",
    error: "Name the discount with at least one non-space character.",
  }),
  kind: discountKind,
  value: t.Optional(t.Nullable(t.Integer({ minimum: 1, maximum: MAX_PRICE }))),
  appliesTo: discountScope,
  targets: t.Optional(t.Array(target, { maxItems: 500 })),
  minSubtotal: t.Integer({ minimum: 0, maximum: MAX_PRICE }),
  oncePerCustomer: t.Boolean(),
  active: t.Boolean(),
  startsAt: t.Date(),
  endsAt: t.Nullable(t.Date()),
};

export const postBody = t.Refine(
  t.ObjectClosed(
    {
      ...ruleFields,
      minSubtotal: t.Optional(ruleFields.minSubtotal),
      oncePerCustomer: t.Optional(ruleFields.oncePerCustomer),
      active: t.Optional(ruleFields.active),
      startsAt: t.Optional(ruleFields.startsAt),
      endsAt: t.Optional(ruleFields.endsAt),
      codes: codesBody,
    },
    { description: DISCOUNT_RULES },
  ),
  (body) => !ruleBreak(body),
  ruleBreak,
);
export type postBody = UnwrapSchema<typeof postBody>;

export const patchBody = t.Refine(
  t.ObjectClosed(ruleFields, { description: DISCOUNT_RULES }),
  (body) => !ruleBreak(body),
  ruleBreak,
);
export type patchBody = UnwrapSchema<typeof patchBody>;

export const codeParams = t.Object({ id: uuid, codeId: uuid });
export type codeParams = UnwrapSchema<typeof codeParams>;

export const codesQuery = t.ObjectClosed({
  after: t.Optional(uuid),
  take: take(CODES_SHOWN, CODES_SHOWN),
});
export type codesQuery = UnwrapSchema<typeof codesQuery>;

export const codeResult = t.ObjectClosed({
  id: uuid,
  code: t.String(),
  usageLimit: t.Nullable(t.Integer()),
  used: t.Integer(),
});

export const getQuery = t.ObjectClosed({
  q: t.Optional(t.String({ minLength: 1, maxLength: 100 })),
  state: t.Optional(discountState),
  skip,
  take: take(25),
});
export type getQuery = UnwrapSchema<typeof getQuery>;

export const facetsQuery = t.Pick(getQuery, ["q"], {
  additionalProperties: false,
});
export type facetsQuery = UnwrapSchema<typeof facetsQuery>;

export const targetsQuery = t.ObjectClosed({
  q: t.String({ minLength: 1, maxLength: 100 }),
});
export type targetsQuery = UnwrapSchema<typeof targetsQuery>;

export const targetResult = t.ObjectClosed({
  type: targetType,
  id: uuid,
  name: t.String(),
  detail: t.Nullable(t.String()),
});
export type targetResult = UnwrapSchema<typeof targetResult>;

const discountFields = {
  id: uuid,
  name: ruleFields.name,
  kind: discountKind,
  value: t.Nullable(t.Integer()),
  appliesTo: discountScope,
  minSubtotal: t.Integer(),
  oncePerCustomer: t.Boolean(),
  active: t.Boolean(),
  startsAt: t.Date(),
  endsAt: t.Nullable(t.Date()),
  state: discountState,
};

export const discountRow = t.ObjectClosed({
  ...discountFields,
  codes: t.ObjectClosed({
    count: t.Integer(),
    first: t.Nullable(t.String()),
    used: t.Integer(),
    limit: t.Nullable(t.Integer()),
  }),
  targets: t.ArrayUnbounded(
    t.ObjectClosed({ type: targetType, count: t.Integer(), name: t.String() }),
  ),
});
export type discountRow = UnwrapSchema<typeof discountRow>;

export const discountResult = t.ObjectClosed({
  ...discountFields,
  version: t.Integer(),
  createdAt: t.Date(),
  updatedAt: t.Date(),
  targets: t.ArrayUnbounded(targetResult),
  codes: t.Array(codeResult, { maxItems: CODES_SHOWN }),
  codeCount: t.Integer(),
  reach: t.ObjectClosed({
    products: t.Nullable(t.Integer()),
    variants: t.Integer(),
  }),
  stats: t.ObjectClosed({
    orders: t.Integer(),
    pending: t.Integer(),
    discountGiven: t.Integer(),
    revenue: t.Integer(),
  }),
});
export type discountResult = UnwrapSchema<typeof discountResult>;

export const facets = t.ObjectClosed({
  state: t.Record(
    t.Union([t.Literal("all"), ...discountState.anyOf]),
    t.Integer(),
  ),
  redemptions: t.Integer(),
  discountGiven: t.Integer(),
  revenue: t.Integer(),
  endingSoon: t.Integer(),
});
export type facets = UnwrapSchema<typeof facets>;
