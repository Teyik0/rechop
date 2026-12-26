import { Link } from "@tanstack/react-router";

import { sameItem, setCode, setQuantity, useCart } from "../lib/cart";
import { formatRate } from "../lib/format";
import type { CartItem, Quote } from "../lib/rechop";
import { useShop } from "../lib/shop";
import type { Texts } from "../lib/texts";
import { Price, usePrice } from "./price";
import { Quantity } from "./quantity";

type Line = Quote["lines"][number];

const itemOf = (line: Line): CartItem => ({
  variantId: line.variantId,
  quantity: line.quantity,
  ...(line.selections.length && {
    selections: line.selections.map(({ optionId, quantity, variantId }) => ({
      optionId,
      quantity,
      ...(variantId && { variantId }),
    })),
  }),
});

const issueOf = (texts: Texts, line: Line) => {
  switch (line.issue) {
    case "UNAVAILABLE":
      return texts.lineUnavailable;
    case "INSUFFICIENT_STOCK":
      return texts.lineStock(line.available);
    case "CHOICE_INCOMPLETE":
    case "CHOICE_UNAVAILABLE":
      return texts.lineChoice;
    default:
      return null;
  }
};

const outranked = (quote: Quote) =>
  quote.promotions.some(
    ({ code, status }) =>
      code === quote.discount?.code && status === "outranked",
  );

const savedLines = (saved: CartItem[], lines: Line[]) => {
  const bought = lines.filter(({ giftOf }) => !giftOf);
  const exact = new Map(
    bought.map((line) => [
      line,
      saved.find((item) => sameItem(item, itemOf(line))),
    ]),
  );
  const unmatched = saved.filter((item) => ![...exact.values()].includes(item));
  return new Map(
    bought.map((line) => {
      const found = exact.get(line);
      if (found) {
        return [line, found];
      }
      const orphans = bought.filter(
        (one) => one.variantId === line.variantId && !exact.get(one),
      );
      const left = unmatched.filter(
        ({ variantId }) => variantId === line.variantId,
      );
      return [line, left[orphans.indexOf(line)] ?? itemOf(line)];
    }),
  );
};

export const codeProblem = (
  texts: Texts,
  quote: Quote,
  price: (amount: number) => string,
) => {
  const { discount } = quote;
  if (!discount?.problem) {
    return null;
  }
  if (outranked(quote)) {
    return texts.codeOutranked;
  }
  if (discount.missing === null) {
    return texts.codeNotApplicable;
  }
  return texts.codeKept(discount.missing ? price(discount.missing) : null);
};

export const blockedText = (texts: Texts, quote: Quote) => {
  if (!quote.blockedBy) {
    return null;
  }
  const issue = quote.lines.find((line) => line.issue);
  if (issue) {
    return issueOf(texts, issue);
  }
  if (!(quote.shipping || quote.pickup)) {
    return texts.blockedShipping;
  }
  if (quote.pickup && !quote.pickup.times.length) {
    return texts.pickupClosed;
  }
  if (quote.discount?.problem && !outranked(quote)) {
    return quote.discount.missing === null
      ? texts.blockedRemoveCode
      : texts.blockedCompleteCode;
  }
  return texts.cartBlocked;
};

export function RemoveCode() {
  const { texts } = useShop();
  const { discountCode } = useCart();
  return discountCode ? (
    <button
      className="link w-fit text-sm"
      onClick={() => setCode(undefined)}
      type="button"
    >
      {texts.removeCode} {discountCode}
    </button>
  ) : null;
}

export function LineList({
  editable = false,
  quote,
}: {
  editable?: boolean;
  quote: Quote;
}) {
  const { prefix, texts } = useShop();
  const cart = useCart();
  const saved = savedLines(cart.items, quote.lines);
  const savedOf = (line: Line) => saved.get(line) ?? itemOf(line);
  return (
    <ul className="divide-line grid divide-y">
      {quote.lines.map((line) => {
        const issue = issueOf(texts, line);
        const name = line.productSlug ? (
          <Link
            className="first-letter:uppercase"
            params={{ locale: prefix, slug: line.productSlug }}
            to="/{-$locale}/products/$slug"
          >
            {line.productName}
          </Link>
        ) : (
          line.productName
        );
        return (
          <li
            className="grid grid-cols-[64px_minmax(0,1fr)_auto] gap-4 py-4 first:pt-0"
            key={line.giftOf ?? line.id ?? JSON.stringify(itemOf(line))}
          >
            <div className="bg-card border-line size-16 overflow-hidden rounded-(--radius-box) border">
              {line.productImage ? (
                <img
                  alt=""
                  className="size-full object-cover"
                  height={64}
                  src={line.productImage}
                  width={64}
                />
              ) : null}
            </div>
            <div className="grid content-start gap-1">
              <p className="font-semibold first-letter:uppercase">{name}</p>
              {line.variantName ? (
                <p className="text-mute text-sm first-letter:uppercase">
                  {line.variantName}
                </p>
              ) : null}
              {line.contents.length ? (
                <ul className="text-mute text-sm">
                  {line.contents.map((part) => (
                    <li key={`${part.optionId}:${part.variantId ?? "-"}`}>
                      {part.quantity} × {part.name}
                      {part.variantName ? ` · ${part.variantName}` : null}
                    </li>
                  ))}
                </ul>
              ) : null}
              {line.perishable ? (
                <p className="text-mute text-sm">{texts.perishable}</p>
              ) : null}
              {issue ? (
                <p className="text-danger text-sm" role="alert">
                  {issue}
                </p>
              ) : null}
              {editable && !line.giftOf ? (
                <div className="mt-2 flex flex-wrap items-center gap-4">
                  <Quantity
                    label={line.productName}
                    max={10_000}
                    onChange={(value) => setQuantity(savedOf(line), value)}
                    value={line.quantity}
                  />
                  <button
                    className="link text-sm"
                    onClick={() => setQuantity(savedOf(line), 0)}
                    type="button"
                  >
                    {texts.remove}
                  </button>
                </div>
              ) : null}
              {editable ? null : (
                <p className="text-mute text-sm">× {line.quantity}</p>
              )}
            </div>
            <p className="text-right">
              {line.giftOf ? (
                texts.gift
              ) : (
                <Price amount={line.totalPrice} currency={quote.currency} />
              )}
            </p>
          </li>
        );
      })}
    </ul>
  );
}

const shippingOf = (
  texts: Texts,
  quote: Quote,
  price: (amount: number) => string,
) => {
  if (quote.pickup === null && quote.shipping === null) {
    return texts.shippingLater;
  }
  return quote.shippingAmount ? price(quote.shippingAmount) : texts.free;
};

export function Totals({ quote }: { quote: Quote }) {
  const { texts } = useShop();
  const price = usePrice();
  const almost = quote.promotions.filter(
    ({ missingAmount, status }) => status === "almost" && missingAmount,
  );
  return (
    <div className="grid gap-3 text-sm">
      <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-2">
        <dt>{texts.subtotal}</dt>
        <dd className="text-right tabular-nums">
          {price(quote.subtotalAmount)}
        </dd>
        {quote.discountAmount ? (
          <>
            <dt>{texts.discount}</dt>
            <dd className="text-right tabular-nums">
              − {price(quote.discountAmount)}
            </dd>
          </>
        ) : null}
        <dt>{quote.pickup ? texts.pickup : texts.shipping}</dt>
        <dd className="text-right tabular-nums">
          {shippingOf(texts, quote, price)}
        </dd>
      </dl>
      <p className="border-line flex justify-between gap-4 border-t pt-3 text-base font-semibold">
        <span>{texts.total}</span>
        <span className="tabular-nums">{price(quote.totalAmount)}</span>
      </p>
      {!quote.pickup && quote.shipping ? (
        <p className="text-mute">
          {texts.deliveryTime(quote.shipping.maxDays)}
        </p>
      ) : null}
      <Taxes quote={quote} />
      {almost.map((promotion) => (
        <p className="text-mute" key={promotion.discountId}>
          {promotion.name} · {texts.almost(price(promotion.missingAmount ?? 0))}
        </p>
      ))}
    </div>
  );
}

function Taxes({ quote }: { quote: Quote }) {
  const { locale, texts } = useShop();
  const price = usePrice();
  if (quote.taxScheme === "FRANCHISE") {
    return <p className="text-mute">{texts.vatFranchise}</p>;
  }
  if (quote.taxScheme === "EXPORT") {
    return <p className="text-mute">{texts.vatExport}</p>;
  }
  return quote.taxes.map(({ taxAmount, taxRate }) => (
    <p className="text-mute flex justify-between gap-4" key={taxRate}>
      <span>{texts.vatIncluded(formatRate(taxRate, locale))}</span>
      <span className="tabular-nums">{price(taxAmount)}</span>
    </p>
  ));
}
