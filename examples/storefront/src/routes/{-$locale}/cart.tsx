import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";

import { usePrice } from "../../components/price";
import {
  blockedText,
  codeProblem,
  LineList,
  RemoveCode,
  Totals,
} from "../../components/summary";
import { emptyCart, setCode } from "../../lib/cart";
import { useQuote } from "../../lib/quote";
import { useShop } from "../../lib/shop";
import { refusalOf, textsOf } from "../../lib/texts";

const CODE = /^[A-Z0-9_-]{3,32}$/u;

export const Route = createFileRoute("/{-$locale}/cart")({
  head: ({ match }) => ({
    meta: [
      {
        title: `${textsOf(match.context.locale).cartTitle} · ${match.context.store.name}`,
      },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: CartPage,
});

function CartPage() {
  const { prefix, texts } = useShop();
  const { cart, pending, problem, quote, removed } = useQuote();
  const empty = !cart.items.length;
  return (
    <div className="grid gap-8">
      <h1 className="text-4xl sm:text-5xl">{texts.cartTitle}</h1>
      {removed ? (
        <p className="text-danger" role="status">
          {texts.lineRemoved}
        </p>
      ) : null}
      {empty && !pending ? (
        <div className="grid justify-items-start gap-4">
          <p>{texts.cartEmpty}</p>
          <Link className="button" params={{ locale: prefix }} to="/{-$locale}">
            {texts.keepShopping}
          </Link>
        </div>
      ) : null}
      {problem ? (
        <div className="grid gap-2">
          <p className="text-danger" role="alert">
            {refusalOf(texts, problem)}
          </p>
          <RemoveCode />
          <button
            className="link w-fit text-sm"
            onClick={emptyCart}
            type="button"
          >
            {texts.emptyCart}
          </button>
        </div>
      ) : null}
      {quote ? (
        <div className="grid items-start gap-10 md:grid-cols-[minmax(0,1fr)_340px]">
          <LineList editable quote={quote} />
          <aside
            aria-busy={pending}
            className="border-line bg-card grid gap-5 rounded-(--radius-box) border p-5"
          >
            <DiscountCode current={cart.discountCode} quote={quote} />
            <Totals quote={quote} />
            {quote.blockedBy ? (
              <p className="text-danger text-sm" role="alert">
                {blockedText(texts, quote)}
              </p>
            ) : null}
            {quote.blockedBy || pending ? (
              <button className="button" disabled type="button">
                {texts.checkout}
              </button>
            ) : (
              <Link
                className="button"
                params={{ locale: prefix }}
                to="/{-$locale}/checkout"
              >
                {texts.checkout}
              </Link>
            )}
          </aside>
        </div>
      ) : null}
      {pending && !quote && !empty ? (
        <p className="text-mute">{texts.loading}</p>
      ) : null}
    </div>
  );
}

function DiscountCode({
  current,
  quote,
}: {
  current: string | undefined;
  quote: NonNullable<ReturnType<typeof useQuote>["quote"]>;
}) {
  const { texts } = useShop();
  const price = usePrice();
  const [typed, setTyped] = useState(current ?? "");
  const [invalid, setInvalid] = useState(false);
  const problem = codeProblem(texts, quote, price);
  if (current) {
    return (
      <div className="grid gap-1 text-sm">
        <p className="flex items-center justify-between gap-3">
          <span className="font-mono">{current}</span>
          <button
            className="link"
            onClick={() => setCode(undefined)}
            type="button"
          >
            {texts.removeCode}
          </button>
        </p>
        {problem ? (
          <p className="text-danger" role="alert">
            {problem}
          </p>
        ) : null}
      </div>
    );
  }
  return (
    <form
      className="grid gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        const code = typed.trim().toUpperCase();
        setInvalid(Boolean(code) && !CODE.test(code));
        if (!code || CODE.test(code)) {
          setCode(code || undefined);
        }
      }}
    >
      <label className="text-sm font-semibold" htmlFor="code">
        {texts.code}
      </label>
      <div className="flex gap-2">
        <input
          aria-describedby={invalid ? "code-invalid" : undefined}
          aria-invalid={invalid}
          autoComplete="off"
          className="field uppercase"
          id="code"
          onChange={(event) => setTyped(event.target.value)}
          value={typed}
        />
        <button className="button-ghost" type="submit">
          {texts.apply}
        </button>
      </div>
      {invalid ? (
        <p className="text-danger text-sm" id="code-invalid" role="alert">
          {texts.codeInvalid}
        </p>
      ) : null}
    </form>
  );
}
