import type { UnwrapSchema } from "elysia";

import { textEdits, textTranslations, translated } from "../locales/model";
import {
  CURRENCIES,
  MAX_PRICE,
  MAX_PRICED_STORES,
} from "../price-lists/constants";
import { amounts, currency } from "../price-lists/model";
import { repeated, skip, t, take, uuid } from "../shared";

export const discountKind = t.Union([
  t.Literal("PERCENT"),
  t.Literal("AMOUNT"),
  t.Literal("FIXED_PRICE"),
  t.Literal("FREE_SHIPPING"),
  t.Literal("BUY_GET"),
]);
export type discountKind = UnwrapSchema<typeof discountKind>;

export const hasValue = (kind: discountKind) =>
  kind === "AMOUNT" || kind === "FIXED_PRICE";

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

const amountRange = { maximum: MAX_PRICE };

const offerAmount = t.ObjectClosed({
  currency,
  value: t.Optional(
    t.Nullable(t.Integer({ minimum: 1, ...amountRange }), {
      description: "Of an AMOUNT or FIXED_PRICE discount only.",
    }),
  ),
  minSubtotal: t.Integer({
    minimum: 0,
    ...amountRange,
    description: "Eligible amount needed in this currency, 0 for none.",
  }),
});
export type offerAmount = UnwrapSchema<typeof offerAmount>;

const offerAmounts = t.Array(offerAmount, {
  maxItems: CURRENCIES.length,
  description:
    "One entry per currency, in its smallest unit, such as cents. A discount with amounts applies only in stores that sell in these currencies; with none, in every currency.",
});

const offerStores = t.Nullable(
  t.Array(uuid, {
    minItems: 1,
    maxItems: MAX_PRICED_STORES,
    uniqueItems: true,
  }),
  {
    description:
      "The only stores that offer it, by id from list_stores; null for every store, new ones included.",
  },
);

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
  amounts?: offerAmount[];
  appliesTo: discountScope;
  endsAt?: When | null;
  getQuantity?: number | null;
  gift?: boolean;
  kind: discountKind;
  minQuantity?: number;
  percent?: number | null;
  startsAt?: When;
  targets?: target[];
}

const percentBreak = ({ kind, percent }: DiscountRule) => {
  if (kind === "PERCENT" || kind === "BUY_GET") {
    return percent ? "" : `A ${kind} discount needs a percent from 1 to 100`;
  }
  return percent ? "Only a PERCENT or BUY_GET discount takes a percent" : "";
};

const amountsBreak = ({ kind, amounts: sent = [] }: DiscountRule) => {
  const twice = repeated(sent.map((one) => one.currency));
  if (twice) {
    return `Currency ${twice} is sent twice: send it once.`;
  }
  if (hasValue(kind)) {
    return sent.length && sent.every(({ value }) => value)
      ? ""
      : `${kind} needs a value in each currency it applies in, at least one`;
  }
  if (sent.some(({ value }) => value)) {
    return "Only an AMOUNT or FIXED_PRICE discount takes a value per currency";
  }
  return sent.length && sent.every(({ minSubtotal }) => !minSubtotal)
    ? "Send no amounts: this discount has no minimum"
    : "";
};

const buyGetBreak = ({
  percent,
  appliesTo,
  getQuantity,
  gift,
  targets = [],
}: DiscountRule) => {
  const gets = targets.filter(({ role }) => role === "GET");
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
    !(gets.length === 1 && only && "variantId" in only && percent === 100)
    ? "A gift is a single GET variant added to the cart, with percent 100"
    : "";
};

const kindBreak = (rule: DiscountRule) => {
  const { kind, appliesTo, getQuantity, minQuantity = 1, targets = [] } = rule;
  if (kind === "BUY_GET") {
    return buyGetBreak(rule);
  }
  if (rule.gift) {
    return "Only a BUY_GET discount gives a gift";
  }
  if (getQuantity !== undefined && getQuantity !== null) {
    return "Only a BUY_GET discount takes a getQuantity";
  }
  if (targets.some(({ role }) => role === "GET")) {
    return "Only a BUY_GET discount takes GET targets";
  }
  if (kind === "FIXED_PRICE" && (appliesTo !== "ITEMS" || minQuantity < 2)) {
    return "A FIXED_PRICE discount prices groups of minQuantity (2 or more) targeted items";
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
  return percentBreak(rule) || amountsBreak(rule) || kindBreak(rule);
};

const DISCOUNT_RULES =
  "PERCENT takes a percent, AMOUNT a value per currency in amounts, FIXED_PRICE the price per currency of each group of minQuantity (2 or more) targeted items, FREE_SHIPPING neither. amounts also holds the minimum subtotal of any kind; leave it empty for a percent or a free shipping without a minimum. ITEMS needs at least one target, ORDER none. BUY_GET: percent off getQuantity GET items for each minQuantity items bought: the BUY targets with appliesTo ITEMS, every item with appliesTo ORDER (no BUY target); gift: true adds its single GET variant to the cart once per order, with percent 100; otherwise the cheapest GET items of the cart come off. Each target once per role. endsAt comes after startsAt. An automatic discount applies without a code; combinable discounts stack, the others never; FREE_SHIPPING always adds to the others, whatever combinable says.";

export const discountName = t.String({
  minLength: 1,
  maxLength: 100,
  pattern: "\\S",
  error: "Name the discount with at least one non-space character.",
});

export const ruleFields = {
  kind: discountKind,
  percent: t.Optional(t.Nullable(t.Integer({ minimum: 1, maximum: 100 }))),
  amounts: offerAmounts,
  storeIds: offerStores,
  appliesTo: discountScope,
  combinable: t.Optional(t.Boolean()),
  targets: t.Optional(t.Array(target, { maxItems: 500 })),
  minQuantity: t.Optional(t.Integer({ minimum: 1, maximum: 100 })),
  getQuantity: t.Optional(t.Nullable(t.Integer({ minimum: 1, maximum: 100 }))),
  gift: t.Optional(t.Boolean()),
  oncePerCustomer: t.Boolean({
    description:
      "Each customer uses it once, whatever the code. A guest who types a code is checked by their email; an automatic discount with this limit is only offered to customers signed in to an account.",
  }),
  active: t.Boolean(),
  startsAt: t.Date(),
  endsAt: t.Nullable(t.Date()),
};

export const omittedRule = {
  combinable: false,
  minQuantity: 1,
  getQuantity: null,
  gift: false,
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
      amounts: t.Optional(ruleFields.amounts),
      storeIds: t.Optional(ruleFields.storeIds),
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
  kind: t.Optional(discountKind),
  automatic: t.Optional(t.Boolean()),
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
  kind: discountKind,
  percent: t.Nullable(t.Integer()),
  amounts: t.ArrayUnbounded(
    t.ObjectClosed({
      currency,
      value: t.Nullable(t.Integer()),
      minSubtotal: t.Integer(),
    }),
    {
      description:
        "One entry per currency it applies in; empty for every currency, without a minimum.",
    },
  ),
  storeIds: t.Nullable(t.ArrayUnbounded(uuid), {
    description: "The only stores that offer it; null for every store.",
  }),
  appliesTo: discountScope,
  automatic: t.Boolean(),
  combinable: t.Boolean(),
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
