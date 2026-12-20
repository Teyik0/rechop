import { CARD_MINIMUM } from "../../orders/constants";
import { VariantNotAvailable } from "../../orders/errors";
import type { CartItem, CartLine } from "../../orders/helpers/cart";
import { sumLines } from "../../orders/helpers/totals";
import type * as DiscountModel from "../model";

export interface Offer {
  appliesTo: DiscountModel.discountScope;
  buys: Set<string> | null;
  code: string | null;
  codeId: string | null;
  combinable: boolean;
  discountId: string;
  getQuantity: number | null;
  gets: Set<string>;
  gift: string | null;
  kind: DiscountModel.discountKind;
  minQuantity: number;
  minSubtotal: number;
  name: string;
  value: number | null;
}

type Amounts = Map<string, number>;

type Verdict =
  | { ok: true; amounts: Amounts; freeShipping: boolean; gift?: CartLine }
  | {
      ok: false;
      status: "none" | "almost" | "unavailable";
      reason: string;
      missingQuantity: number | null;
      missingAmount: number | null;
    };

export interface Promotion {
  amount: number;
  code: string | null;
  discountId: string;
  kind: DiscountModel.discountKind;
  missingAmount: number | null;
  missingQuantity: number | null;
  name: string;
  shippingAmount: number;
  status: DiscountModel.promotionStatus;
}

const GIFT = "gift:";

export const giftKey = (discountId: string) => `${GIFT}${discountId}`;

export const isGift = (key: string) => key.startsWith(GIFT);

export const giftOf = (key: string) =>
  isGift(key) ? key.slice(GIFT.length) : null;

export const giftItems = (
  offers: Offer[],
  paid?: CartLine[],
): Pick<CartItem, "key" | "variantId" | "quantity">[] =>
  offers.flatMap((offer) =>
    offer.gift && (!paid || earnsGift(offer, paid))
      ? [
          {
            key: giftKey(offer.discountId),
            variantId: offer.gift,
            quantity: offer.getQuantity ?? 1,
          },
        ]
      : [],
  );

const unitsOf = (lines: CartLine[]) =>
  lines.reduce((sum, { quantity }) => sum + quantity, 0);

const baseOf = (lines: { totalPrice: number }[]) =>
  lines.reduce((sum, { totalPrice }) => sum + totalPrice, 0);

const reaches = (set: Set<string> | null, { variantId }: CartLine) =>
  !set || set.has(variantId);

const percentOf = (amount: number, percent: number) =>
  Number((BigInt(amount) * BigInt(percent)) / 100n);

function spread(off: number, parts: { key: string; totalPrice: number }[]) {
  const base = baseOf(parts);
  const upTo = (subtotal: number) =>
    base ? Number((BigInt(off) * BigInt(subtotal)) / BigInt(base)) : 0;
  const amounts: Amounts = new Map();
  let before = 0;
  for (const { key, totalPrice } of parts) {
    const start = upTo(before);
    before += totalPrice;
    amounts.set(key, (amounts.get(key) ?? 0) + upTo(before) - start);
  }
  return amounts;
}

const refused = (
  status: "none" | "almost" | "unavailable",
  reason: string,
  missingQuantity: number | null = null,
  missingAmount: number | null = null,
): Verdict => ({ ok: false, status, reason, missingQuantity, missingAmount });

const granted = (
  amounts: Amounts,
  extra: { freeShipping?: boolean; gift?: CartLine } = {},
): Verdict => ({ ok: true, amounts, freeShipping: false, ...extra });

const noun = ({ code }: Offer) => (code ? "code" : "promotion");

const takesNothing = (offer: Offer) =>
  refused("none", `This ${noun(offer)} takes nothing off this cart`);

const nothingEligible = (offer: Offer) =>
  refused(
    "none",
    `No item of the cart is eligible for this ${noun(offer)}`,
    null,
    offer.minSubtotal,
  );

function threshold(offer: Offer, units: number, base: number) {
  const missingQuantity = Math.max(offer.minQuantity - units, 0);
  const missingAmount = Math.max(offer.minSubtotal - base, 0);
  if (missingQuantity) {
    return refused(
      "almost",
      `This ${noun(offer)} needs ${missingQuantity} more eligible item(s)`,
      missingQuantity,
      missingAmount || null,
    );
  }
  if (missingAmount) {
    return refused(
      "almost",
      `This ${noun(offer)} needs ${offer.minSubtotal} cents of eligible items`,
      null,
      missingAmount,
    );
  }
}

function fixedPrice(offer: Offer, targeted: CartLine[]) {
  const price = offer.value ?? 0;
  const units = targeted
    .toSorted((a, b) => b.unitPrice - a.unitPrice)
    .flatMap(({ key, unitPrice, quantity }) =>
      Array.from({ length: quantity }, () => ({ key, totalPrice: unitPrice })),
    );
  const taken: { key: string; totalPrice: number }[] = [];
  let off = 0;
  for (
    let start = 0;
    start + offer.minQuantity <= units.length;
    start += offer.minQuantity
  ) {
    const group = units.slice(start, start + offer.minQuantity);
    if (baseOf(group) <= price) {
      break;
    }
    off += baseOf(group) - price;
    taken.push(...group);
  }
  return off > 0
    ? granted(spread(off, taken))
    : refused("none", `This ${noun(offer)} takes nothing off these items`);
}

function standard(offer: Offer, lines: CartLine[]): Verdict {
  const targeted = lines.filter((line) => reaches(offer.buys, line));
  if (!targeted.length) {
    return nothingEligible(offer);
  }
  const base = baseOf(targeted);
  const short = threshold(offer, unitsOf(targeted), base);
  if (short) {
    return short;
  }
  const value = offer.value ?? 0;
  if (offer.kind === "FREE_SHIPPING") {
    return granted(new Map(), { freeShipping: true });
  }
  if (offer.kind === "FIXED_PRICE") {
    return fixedPrice(offer, targeted);
  }
  const off =
    offer.kind === "PERCENT" ? percentOf(base, value) : Math.min(value, base);
  return granted(spread(off, targeted));
}

function freeUnits(
  offer: Offer,
  lines: CartLine[],
  getQuantity: number,
): Verdict {
  const both = (line: CartLine) =>
    reaches(offer.buys, line) && offer.gets.has(line.variantId);
  const count = (keep: (line: CartLine) => boolean) =>
    unitsOf(lines.filter(keep));
  const shared = count(both);
  const buyOnly = count((line) => reaches(offer.buys, line) && !both(line));
  const getOnly = count(
    (line) => offer.gets.has(line.variantId) && !both(line),
  );
  const { minQuantity } = offer;
  const groups = Math.min(
    Math.floor((getOnly + shared) / getQuantity),
    Math.floor((buyOnly + shared) / minQuantity),
    Math.floor((buyOnly + getOnly + shared) / (minQuantity + getQuantity)),
  );
  if (!groups) {
    const missing = Math.max(
      getQuantity - getOnly - shared,
      minQuantity - buyOnly - shared,
      minQuantity + getQuantity - buyOnly - getOnly - shared,
      1,
    );
    return refused(
      "almost",
      `This ${noun(offer)} needs ${missing} more eligible item(s)`,
      missing,
    );
  }
  let need = groups * getQuantity;
  let sharedLeft = buyOnly + shared - groups * minQuantity;
  const amounts: Amounts = new Map();
  for (const line of lines
    .filter((one) => offer.gets.has(one.variantId))
    .toSorted((a, b) => a.unitPrice - b.unitPrice)) {
    const cap = both(line) ? Math.min(need, sharedLeft) : need;
    const units = Math.min(line.quantity, cap);
    if (units) {
      amounts.set(
        line.key,
        percentOf(units * line.unitPrice, offer.value ?? 0),
      );
      need -= units;
      if (both(line)) {
        sharedLeft -= units;
      }
    }
  }
  return granted(amounts);
}

function buyGet(offer: Offer, lines: CartLine[], gift?: CartLine | Error) {
  const bought = lines.filter((line) => reaches(offer.buys, line));
  const getQuantity = offer.getQuantity ?? 1;
  if (gift instanceof VariantNotAvailable) {
    return refused(
      "none",
      `This store does not sell the gift of this ${noun(offer)}`,
    );
  }
  if (!(
    bought.length || lines.some(({ variantId }) => offer.gets.has(variantId))
  )) {
    return nothingEligible(offer);
  }
  const short = threshold(
    { ...offer, minQuantity: offer.gift ? offer.minQuantity : 0 },
    unitsOf(bought),
    baseOf(bought),
  );
  if (short) {
    return short;
  }
  if (!offer.gift) {
    return freeUnits(offer, lines, getQuantity);
  }
  if (!gift || gift instanceof Error) {
    return refused(
      "unavailable",
      `The gift of this ${noun(offer)} is out of stock`,
    );
  }
  const off = percentOf(gift.totalPrice, offer.value ?? 0);
  return off
    ? granted(new Map([[gift.key, off]]), { gift })
    : refused("none", `This ${noun(offer)} takes nothing off its gift`);
}

function earnsGift(offer: Offer, paid: CartLine[]) {
  const verdict = buyGet(offer, paid);
  return verdict.ok || verdict.status === "unavailable";
}

const evaluate = (offer: Offer, lines: CartLine[], gift?: CartLine | Error) =>
  offer.kind === "BUY_GET"
    ? buyGet(offer, lines, gift)
    : standard(offer, lines);

const classOf = (offer: Offer) => {
  if (offer.kind === "FREE_SHIPPING") {
    return "shipping";
  }
  return offer.kind !== "BUY_GET" && offer.appliesTo === "ORDER"
    ? "order"
    : "item";
};

function stack(
  chosen: Offer[],
  verdicts: Map<string, Verdict>,
  lines: CartLine[],
  shippingRate: number,
) {
  const grantedTo = (offer: Offer) => {
    const verdict = verdicts.get(offer.discountId);
    return verdict?.ok ? verdict : undefined;
  };
  const best = new Map<string, { discountId: string; amount: number }>();
  const gifts: CartLine[] = [];
  for (const offer of chosen.filter((one) => classOf(one) === "item")) {
    const verdict = grantedTo(offer);
    if (verdict?.gift) {
      gifts.push({ ...verdict.gift, giftOf: offer.discountId });
    }
    for (const [key, amount] of verdict?.amounts ?? []) {
      if (amount > (best.get(key)?.amount ?? 0)) {
        best.set(key, { discountId: offer.discountId, amount });
      }
    }
  }
  const applied = new Map<string, number>();
  for (const { discountId, amount } of best.values()) {
    applied.set(discountId, (applied.get(discountId) ?? 0) + amount);
  }
  let priced = [...lines, ...gifts].map((line) => ({
    ...line,
    discountAmount: best.get(line.key)?.amount ?? 0,
  }));
  const dropped = new Map<string, Verdict>();
  const orderOffers = chosen
    .filter((one) => classOf(one) === "order")
    .toSorted(
      (a, b) => Number(b.kind === "PERCENT") - Number(a.kind === "PERCENT"),
    );
  const remaining = () =>
    priced
      .filter(({ key }) => !isGift(key))
      .map((line) => ({
        ...line,
        totalPrice: line.totalPrice - line.discountAmount,
      }));
  const afterItems = remaining();
  for (const offer of orderOffers) {
    const reached = standard(offer, afterItems);
    if (!reached.ok) {
      dropped.set(offer.discountId, reached);
      continue;
    }
    const verdict = standard(
      { ...offer, minSubtotal: 0, minQuantity: 1 },
      remaining(),
    );
    if (!verdict.ok) {
      continue;
    }
    priced = priced.map((line) => ({
      ...line,
      discountAmount:
        line.discountAmount + (verdict.amounts.get(line.key) ?? 0),
    }));
    applied.set(
      offer.discountId,
      [...verdict.amounts.values()].reduce((sum, amount) => sum + amount, 0),
    );
  }
  const left = priced
    .filter(({ key }) => !isGift(key))
    .map((line) => ({
      ...line,
      totalPrice: line.totalPrice - line.discountAmount,
    }));
  const shipper = chosen.find(
    (offer) =>
      classOf(offer) === "shipping" &&
      grantedTo(offer) &&
      standard(offer, left).ok,
  );
  const totals = sumLines(priced, shipper ? 0 : shippingRate);
  const shipped = new Map(shipper ? [[shipper.discountId, shippingRate]] : []);
  return { totals, applied, shipped, dropped, left };
}

const EXHAUSTIVE_UP_TO = 6;

function subsets(offers: Offer[]) {
  if (offers.length > EXHAUSTIVE_UP_TO) {
    return [
      offers,
      ...offers.map((left) => offers.filter((offer) => offer !== left)),
    ];
  }
  const full = 2 ** offers.length - 1;
  return Array.from({ length: full }, (_, index) =>
    offers.filter(
      (_offer, bit) => Math.floor((full - index) / 2 ** bit) % 2 === 1,
    ),
  ).toSorted((a, b) => b.length - a.length);
}

function candidates(offers: Offer[]) {
  const { shipping = [], goods = [] } = Object.groupBy(offers, (offer) =>
    classOf(offer) === "shipping" ? "shipping" : "goods",
  );
  const groups = [
    ...subsets(goods.filter(({ combinable }) => combinable)),
    ...goods.filter(({ combinable }) => !combinable).map((offer) => [offer]),
    [],
  ];
  const automaticFirst = shipping.toSorted(
    (a, b) => Number(a.codeId !== null) - Number(b.codeId !== null),
  );
  return shipping.length
    ? groups.flatMap((group) => [[...group, ...automaticFirst], group])
    : groups;
}

const payable = ({ totals }: ReturnType<typeof stack>) =>
  !(totals.totalAmount > 0 && totals.totalAmount < CARD_MINIMUM);

function statusOf(verdict: Verdict, saved: number) {
  if (saved) {
    return "applied";
  }
  return verdict.ok || verdict.status === "none" ? "outranked" : verdict.status;
}

const promotionOf = (
  offer: Offer,
  verdict: Verdict,
  { amount, shippingAmount }: { amount: number; shippingAmount: number },
): Promotion => ({
  discountId: offer.discountId,
  name: offer.name,
  kind: offer.kind,
  code: offer.code,
  amount,
  shippingAmount,
  status: statusOf(verdict, amount + shippingAmount),
  missingQuantity: verdict.ok ? null : verdict.missingQuantity,
  missingAmount: verdict.ok ? null : verdict.missingAmount,
});

export function applyOffers(
  lines: CartLine[],
  offers: Offer[],
  gifts: Map<string, CartLine | Error>,
  shippingRate: number,
) {
  const verdicts = new Map(
    offers.map((offer) => [
      offer.discountId,
      classOf(offer) === "shipping" && !shippingRate
        ? takesNothing(offer)
        : evaluate(offer, lines, gifts.get(giftKey(offer.discountId))),
    ]),
  );
  const qualified = offers.filter(
    ({ discountId }) => verdicts.get(discountId)?.ok,
  );
  const [result = stack([], verdicts, lines, shippingRate)] = candidates(
    qualified,
  )
    .map((group) => stack(group, verdicts, lines, shippingRate))
    .filter(payable)
    .toSorted((a, b) => a.totals.totalAmount - b.totals.totalAmount);
  const settled = (offer: Offer) =>
    classOf(offer) === "shipping" && shippingRate && !result.shipped.size
      ? standard(offer, result.left)
      : (result.dropped.get(offer.discountId) ??
        (verdicts.get(offer.discountId) as Verdict));
  const promotions = offers.flatMap((offer) => {
    const verdict = settled(offer);
    if (!verdict.ok && verdict.status === "none") {
      return [];
    }
    return [
      promotionOf(offer, verdict, {
        amount: result.applied.get(offer.discountId) ?? 0,
        shippingAmount: result.shipped.get(offer.discountId) ?? 0,
      }),
    ];
  });
  const alone = (offer: Offer) => {
    const verdict = verdicts.get(offer.discountId) as Verdict;
    if (!verdict.ok) {
      return verdict;
    }
    const single = stack([offer], verdicts, lines, shippingRate);
    if (!(
      single.applied.get(offer.discountId) ||
      single.shipped.get(offer.discountId)
    )) {
      return takesNothing(offer);
    }
    return payable(single)
      ? verdict
      : refused(
          "none",
          "This code brings the total under the 1.00 card payment minimum",
        );
  };
  return {
    ...result.totals,
    promotions,
    verdictOf: (offer: Offer) => alone(offer),
  };
}

export type Applied = ReturnType<typeof applyOffers>;
