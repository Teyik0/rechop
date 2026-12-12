import type { UnwrapSchema } from "elysia";

import { textEdits, textTranslations, translated } from "../locales/model";
import { MAX_PRICE } from "../price-lists/constants";
import { amounts } from "../price-lists/model";
import { skip, t, take, uuid } from "../shared";

export const discountKind = t.Union([
  t.Literal("PERCENT"),
  t.Literal("AMOUNT"),
  t.Literal("FREE_SHIPPING"),
  t.Literal("FIXED_PRICE"),
]);
export type discountKind = UnwrapSchema<typeof discountKind>;

export const discountType = t.Union([
  t.Literal("STANDARD"),
  t.Literal("BUY_GET"),
]);
export type discountType = UnwrapSchema<typeof discountType>;

export const targetRole = t.Union([t.Literal("BUY"), t.Literal("GET")]);
export type targetRole = UnwrapSchema<typeof targetRole>;

export const promotionStatus = t.Union([
  t.Literal("applied"),
  t.Literal("almost"),
  t.Literal("unavailable"),
  t.Literal("outranked"),
]);
export type promotionStatus = UnwrapSchema<typeof promotionStatus>;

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

const roleField = { role: t.Optional(targetRole) };
const target = t.Union([
  t.ObjectClosed({ productId: uuid, ...roleField }),
  t.ObjectClosed({ variantId: uuid, ...roleField }),
  t.ObjectClosed({ categoryId: uuid, ...roleField }),
  t.ObjectClosed({ collectionId: uuid, ...roleField }),
  t.ObjectClosed({ inventoryId: uuid, ...roleField }),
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
  getQuantity?: number | null;
  gift?: boolean;
  kind: discountKind;
  minQuantity?: number;
  startsAt?: When;
  targets?: target[];
  type?: discountType;
  value?: number | null;
}

const kindBreak = ({
  kind,
  value,
  appliesTo,
  minQuantity = 1,
}: DiscountRule) => {
  if (kind === "PERCENT" && !(value && value <= 100)) {
    return "A PERCENT discount needs a value from 1 to 100";
  }
  if ((kind === "AMOUNT" || kind === "FIXED_PRICE") && !value) {
    return `An ${kind} discount needs a value in cents`;
  }
  if (kind === "FREE_SHIPPING" && value !== undefined && value !== null) {
    return "A FREE_SHIPPING discount takes no value";
  }
  if (kind === "FIXED_PRICE" && (appliesTo !== "ITEMS" || minQuantity < 2)) {
    return "A FIXED_PRICE discount prices groups of minQuantity (2 or more) targeted items";
  }
  return "";
};

const buyGetBreak = ({
  kind,
  value,
  appliesTo,
  getQuantity,
  gift,
  targets = [],
}: DiscountRule) => {
  const gets = targets.filter(({ role }) => role === "GET");
  if (kind !== "PERCENT") {
    return "A BUY_GET discount is a PERCENT off its GET items";
  }
  if (!getQuantity) {
    return "A BUY_GET discount needs a getQuantity";
  }
  if (!gets.length) {
    return "A BUY_GET discount needs at least one GET target";
  }
  if ((appliesTo === "ITEMS") !== targets.length > gets.length) {
    return "A BUY_GET discount with appliesTo ITEMS needs BUY targets; with ORDER every item counts as bought and it takes none";
  }
  const [only] = gets;
  return gift &&
    !(gets.length === 1 && only && "variantId" in only && value === 100)
    ? "A gift is a single GET variant added to the cart, with value 100"
    : "";
};

const typeBreak = (rule: DiscountRule) => {
  const { type = "STANDARD", appliesTo, getQuantity, targets = [] } = rule;
  if (type === "BUY_GET") {
    return buyGetBreak(rule);
  }
  if (rule.gift) {
    return "Only a BUY_GET discount gives a gift";
  }
  const gets = targets.filter(({ role }) => role === "GET").length;
  if (getQuantity !== undefined && getQuantity !== null) {
    return "Only a BUY_GET discount takes a getQuantity";
  }
  if (gets) {
    return "Only a BUY_GET discount takes GET targets";
  }
  return (appliesTo === "ITEMS") === targets.length > 0
    ? ""
    : "ITEMS needs at least one target, ORDER takes none";
};

const ruleBreak = (rule: DiscountRule) => {
  const { targets = [], startsAt, endsAt } = rule;
  const keys = targets.map(({ role = "BUY", ...one }) =>
    [role, ...Object.entries(one)].join(":"),
  );
  if (new Set(keys).size !== keys.length) {
    return "A target can only appear once per role";
  }
  if (startsAt && endsAt && new Date(endsAt) <= new Date(startsAt)) {
    return "endsAt must come after startsAt";
  }
  return kindBreak(rule) || typeBreak(rule);
};

const DISCOUNT_RULES =
  "PERCENT takes a value from 1 to 100, AMOUNT a value in cents, FIXED_PRICE the price in cents of each group of minQuantity (2 or more) targeted items, FREE_SHIPPING none. STANDARD: ITEMS needs at least one target, ORDER none. BUY_GET: a PERCENT off getQuantity GET items for each minQuantity items bought: the BUY targets with appliesTo ITEMS, every item with appliesTo ORDER (no BUY target); gift: true adds its single GET variant to the cart once per order, with value 100; otherwise the cheapest GET items of the cart come off. Each target once per role. endsAt comes after startsAt. An automatic discount applies without a code; combinable discounts stack, the others never.";

export const discountName = t.String({
  minLength: 1,
  maxLength: 100,
  pattern: "\\S",
  error: "Name the discount with at least one non-space character.",
});

export const ruleFields = {
  type: t.Optional(discountType),
  kind: discountKind,
  value: t.Optional(t.Nullable(t.Integer({ minimum: 1, maximum: MAX_PRICE }))),
  appliesTo: discountScope,
  combinable: t.Optional(t.Boolean()),
  targets: t.Optional(t.Array(target, { maxItems: 500 })),
  minSubtotal: t.Integer({ minimum: 0, maximum: MAX_PRICE }),
  minQuantity: t.Optional(t.Integer({ minimum: 1, maximum: 100 })),
  getQuantity: t.Optional(t.Nullable(t.Integer({ minimum: 1, maximum: 100 }))),
  gift: t.Optional(t.Boolean()),
  oncePerCustomer: t.Boolean(),
  active: t.Boolean(),
  startsAt: t.Date(),
  endsAt: t.Nullable(t.Date()),
};

const postBreak = (
  body: DiscountRule & { automatic?: boolean; codes?: unknown },
) =>
  Boolean(body.automatic) === Boolean(body.codes)
    ? "An automatic discount takes no codes, any other needs its first codes"
    : ruleBreak(body);

export const postBody = t.Refine(
  t.ObjectClosed(
    {
      ...ruleFields,
      automatic: t.Optional(t.Boolean()),
      translations: textTranslations(discountName),
      minSubtotal: t.Optional(ruleFields.minSubtotal),
      oncePerCustomer: t.Optional(ruleFields.oncePerCustomer),
      active: t.Optional(ruleFields.active),
      startsAt: t.Optional(ruleFields.startsAt),
      endsAt: t.Optional(ruleFields.endsAt),
      codes: t.Optional(codesBody),
    },
    { description: DISCOUNT_RULES },
  ),
  (body) => !postBreak(body),
  postBreak,
);
export type postBody = UnwrapSchema<typeof postBody>;

export const patchBody = t.Refine(
  t.ObjectClosed(
    { ...ruleFields, translations: t.Optional(textEdits(discountName)) },
    { description: DISCOUNT_RULES },
  ),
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

export const discountTarget = t.ObjectClosed({
  type: targetType,
  role: targetRole,
  id: uuid,
  name: t.String(),
  detail: t.Nullable(t.String()),
});

const discountFields = {
  id: uuid,
  name: translated,
  type: discountType,
  kind: discountKind,
  value: t.Nullable(t.Integer()),
  appliesTo: discountScope,
  automatic: t.Boolean(),
  combinable: t.Boolean(),
  minSubtotal: t.Integer(),
  minQuantity: t.Integer(),
  getQuantity: t.Nullable(t.Integer()),
  gift: t.Boolean(),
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
    t.ObjectClosed({
      type: targetType,
      role: targetRole,
      count: t.Integer(),
      name: t.String(),
    }),
  ),
});
export type discountRow = UnwrapSchema<typeof discountRow>;

export const discountResult = t.ObjectClosed({
  ...discountFields,
  version: t.Integer(),
  createdAt: t.Date(),
  updatedAt: t.Date(),
  targets: t.ArrayUnbounded(discountTarget),
  codes: t.Array(codeResult, { maxItems: CODES_SHOWN }),
  codeCount: t.Integer(),
  reach: t.ObjectClosed({
    products: t.Nullable(t.Integer()),
    variants: t.Integer(),
  }),
  stats: t.ObjectClosed({
    orders: t.Integer(),
    pending: t.Integer(),
    discountGiven: amounts,
    revenue: amounts,
  }),
});
export type discountResult = UnwrapSchema<typeof discountResult>;

export const facets = t.ObjectClosed({
  state: t.Record(
    t.Union([t.Literal("all"), ...discountState.anyOf]),
    t.Integer(),
  ),
  redemptions: t.Integer(),
  discountGiven: amounts,
  revenue: amounts,
  endingSoon: t.Integer(),
});
export type facets = UnwrapSchema<typeof facets>;
