import { ParaglideMessage } from "@inlang/paraglide-js-react";
import type { cart as Cart } from "@rechop/server/modules/carts/model";
import type { languageCode } from "@rechop/server/modules/locales/model";
import { FREE_SHIPPING_ABOVE } from "@rechop/server/modules/orders/constants";
import { Link } from "@teyik0/furin/link";
import { LockIcon } from "lucide-react";
import type { ReactNode } from "react";
import { useActionState } from "react";

import { api } from "../../../lib/api";
import { CART_CHANGE, cartError, codeOf } from "../../../lib/cart";
import { formatPrice, freeShippingAbove } from "../../../lib/format";
import { btn, field } from "../../../lib/styles";
import { m } from "../../../paraglide/messages";

const light = `${btn} bg-soft text-ink not-disabled:hover:bg-bone disabled:cursor-not-allowed disabled:opacity-45`;
const alert =
  "flex gap-2 text-[13px] before:mt-[7px] before:size-[7px] before:shrink-0 before:rounded-full before:bg-flare";

const codeOutranked = (cart: Cart) =>
  cart.promotions.some(
    ({ code, status }) =>
      code === cart.discount?.code && status === "outranked",
  );

const blocker = (cart: Cart) => {
  if (cart.lines.some(({ issue }) => issue)) {
    return m.cart_blocked_issues();
  }
  if (cart.discount?.problem && !codeOutranked(cart)) {
    return cart.discount.missing === null
      ? m.cart_blocked_discount_remove()
      : m.cart_blocked_discount_complete();
  }
  return cart.blockedBy && m.cart_blocked();
};

export function CheckoutLink({
  cart,
  children,
  pending,
  signedIn,
}: {
  cart: Cart;
  children: ReactNode;
  pending: boolean;
  signedIn: boolean;
}) {
  if (!signedIn) {
    return (
      <Link className={light} to="/sign-in?returnTo=/cart">
        {children}
      </Link>
    );
  }
  const blocked = Boolean(blocker(cart));
  return blocked || pending ? (
    <button
      aria-describedby={blocked ? "bloque" : undefined}
      className={`${light} gap-2`}
      disabled
      type="button"
    >
      {children}
    </button>
  ) : (
    <Link className={`${light} gap-2`} to="/checkout">
      {children}
    </Link>
  );
}

export function Summary({
  cart,
  locale,
  pending,
  signedIn,
  storeId,
}: {
  cart: Cart;
  locale: languageCode;
  pending: boolean;
  signedIn: boolean;
  storeId: string;
}) {
  const blocked = blocker(cart);
  return (
    <aside
      aria-labelledby="recap"
      className="fog bg-night text-soft grid gap-6 p-6 md:sticky md:top-6 md:self-start md:p-8"
    >
      <h2 className="text-label text-pebble uppercase" id="recap">
        {m.cart_summary_title()}
      </h2>
      <Shipping cart={cart} />
      <Promotions currency={cart.currency} promotions={cart.promotions} />
      {signedIn ? (
        <Discount
          currency={cart.currency}
          discount={cart.discount}
          key={cart.discount?.code}
          locale={locale}
          outranked={codeOutranked(cart)}
          storeId={storeId}
        />
      ) : (
        <p className="text-pebble text-[13px]">
          {m.cart_discount_signed_out()}
        </p>
      )}
      <Totals cart={cart} />
      {signedIn ? (
        <div className="grid gap-2.5">
          {blocked ? (
            <p className={alert} id="bloque" role="status">
              {blocked}
            </p>
          ) : null}
          <CheckoutLink cart={cart} pending={pending} signedIn>
            <LockIcon aria-hidden="true" className="size-3.5 shrink-0" />
            {m.cart_checkout()}
          </CheckoutLink>
          <p className="text-pebble text-[13px]">{m.cart_checkout_note()}</p>
        </div>
      ) : (
        <div className="grid gap-2.5">
          <CheckoutLink cart={cart} pending={pending} signedIn={false}>
            {m.cart_sign_in_to_order()}
          </CheckoutLink>
          <Link
            className={`${btn} border-soft/40 hover:border-soft border`}
            to="/sign-up?returnTo=/cart"
          >
            {m.cart_create_account()}
          </Link>
          <p className="text-pebble text-[13px]">{m.cart_guest_note()}</p>
        </div>
      )}
    </aside>
  );
}

export function Totals({ cart }: { cart: Cart }) {
  return (
    <dl className="border-soft/18 grid grid-cols-[1fr_auto] gap-y-2.5 border-t pt-5 text-[15px] tabular-nums">
      <dt>{m.cart_subtotal()}</dt>
      <dd className="text-right">
        {formatPrice(cart.subtotalAmount, cart.currency)}
      </dd>
      {cart.discountAmount ? (
        <>
          <dt>
            {m.cart_discount()}{" "}
            <span className="text-pebble">
              {cart.promotions
                .filter(({ status }) => status === "applied")
                .map(({ code, name }) => code ?? name)
                .join(" + ")}
            </span>
          </dt>
          <dd className="text-right">
            −{formatPrice(cart.discountAmount, cart.currency)}
          </dd>
        </>
      ) : null}
      <dt>{m.cart_shipping()}</dt>
      <dd className="text-right">
        {cart.shippingAmount
          ? formatPrice(cart.shippingAmount, cart.currency)
          : m.cart_shipping_free()}
      </dd>
      <dt className="text-label text-pebble mt-3 self-end uppercase">
        {m.cart_total_incl_tax()}
      </dt>
      <dd className="text-[40px]/none mt-3 text-right font-light tracking-[-0.03em]">
        {formatPrice(cart.totalAmount, cart.currency)}
      </dd>
    </dl>
  );
}

function Shipping({ cart }: { cart: Cart }) {
  const amount = cart.subtotalAmount - cart.discountAmount;
  const progress = cart.shippingAmount
    ? Math.min(99, Math.floor((amount / FREE_SHIPPING_ABOVE) * 100))
    : 100;
  return (
    <div className="grid gap-2">
      <p className="text-[13px]">
        {cart.shippingAmount ? (
          <ParaglideMessage
            inputs={{
              remaining: formatPrice(
                FREE_SHIPPING_ABOVE - amount + 1,
                cart.currency,
              ),
              threshold: freeShippingAbove(cart.currency),
            }}
            markup={{
              b: ({ children }) => (
                <b className="font-medium tabular-nums">{children}</b>
              ),
            }}
            message={m.cart_shipping_progress}
          />
        ) : (
          m.cart_shipping_reached()
        )}
      </p>
      <div
        aria-label={m.cart_shipping_progress_label()}
        aria-valuemax={100}
        aria-valuemin={0}
        aria-valuenow={progress}
        className="bg-soft/18 h-[3px]"
        role="progressbar"
      >
        <div className="bg-soft h-full" style={{ width: `${progress}%` }} />
      </div>
    </div>
  );
}

function Promotions({
  currency,
  promotions,
}: {
  currency: Cart["currency"];
  promotions: Cart["promotions"];
}) {
  const hints = promotions.flatMap((promotion) => {
    const hint = hintOf(promotion, currency);
    return promotion.code === null && hint
      ? [{ id: promotion.discountId, hint }]
      : [];
  });
  if (!hints.length) {
    return null;
  }
  return (
    <ul className="grid gap-1.5">
      {hints.map(({ id, hint }) => (
        <li className={`${alert} before:bg-ochre`} key={id}>
          {hint}
        </li>
      ))}
    </ul>
  );
}

function hintOf(
  { missingAmount, missingQuantity, name, status }: Cart["promotions"][number],
  currency: Cart["currency"],
) {
  if (status === "unavailable") {
    return m.cart_promotion_unavailable({ promotion: name });
  }
  if (status !== "almost") {
    return null;
  }
  if (missingQuantity) {
    return m.cart_promotion_missing_quantity({
      count: missingQuantity,
      promotion: name,
    });
  }
  return missingAmount
    ? m.cart_promotion_missing_amount({
        amount: formatPrice(missingAmount, currency),
        promotion: name,
      })
    : null;
}

function Discount({
  currency,
  discount,
  locale,
  outranked,
  storeId,
}: {
  currency: Cart["currency"];
  discount: Cart["discount"];
  locale: languageCode;
  outranked: boolean;
  storeId: string;
}) {
  const [state, submit, pending] = useActionState<
    { draft?: string; error?: string },
    FormData
  >(async (_, form) => {
    const draft = form.get("code");
    const { error } = await api
      .stores({ storeId })
      .cart.patch(
        { discountCode: typeof draft === "string" ? draft : null },
        { query: { locale } },
      );
    if (error) {
      return {
        draft: typeof draft === "string" ? draft : undefined,
        error: cartError(codeOf(error.value)),
      };
    }
    window.dispatchEvent(new Event(CART_CHANGE));
    return {};
  }, {});
  const failure =
    state.error && !pending ? (
      <p className={alert} id="code-erreur" role="alert">
        {state.error}
      </p>
    ) : null;
  if (discount) {
    return (
      <form action={submit} className="grid gap-2">
        <div className="border-soft/25 flex items-center justify-between gap-3 border px-3 py-2.5">
          <p className="text-label uppercase" translate="no">
            {discount.code}
          </p>
          <button
            className="text-pebble not-disabled:hover:text-soft text-[13px] underline underline-offset-3 disabled:cursor-wait"
            disabled={pending}
            type="submit"
          >
            <ParaglideMessage
              inputs={{ code: discount.code }}
              markup={{
                sr: ({ children }) => (
                  <span className="sr-only">{children}</span>
                ),
              }}
              message={m.cart_discount_remove}
            />
          </button>
        </div>
        <CodeProblem
          currency={currency}
          discount={discount}
          outranked={outranked}
        />
        {failure}
      </form>
    );
  }
  return (
    <form action={submit} className="grid gap-2">
      <label className="text-label text-pebble uppercase" htmlFor="code">
        {m.cart_discount_label()}
      </label>
      <div className="flex">
        <input
          aria-describedby={failure ? "code-erreur" : undefined}
          aria-invalid={Boolean(failure)}
          autoCapitalize="characters"
          autoComplete="off"
          className={`${field} text-ink flex-1`}
          defaultValue={state.draft}
          id="code"
          name="code"
          pattern="[A-Z0-9_\-]{3,32}"
          placeholder={m.cart_discount_placeholder()}
          required
          spellCheck={false}
          title={m.cart_discount_format()}
        />
        <button
          className="text-label bg-soft/10 not-disabled:hover:bg-soft/20 inline-flex min-h-11 items-center px-4 uppercase disabled:cursor-wait"
          disabled={pending}
          type="submit"
        >
          {m.cart_discount_apply()}
        </button>
      </div>
      {failure}
    </form>
  );
}

function CodeProblem({
  currency,
  discount,
  outranked,
}: {
  currency: Cart["currency"];
  discount: NonNullable<Cart["discount"]>;
  outranked: boolean;
}) {
  if (!discount.problem) {
    return null;
  }
  return (
    <p className={alert}>
      {outranked ? (
        m.cart_discount_outranked()
      ) : (
        <>
          {m.cart_discount_kept()}{" "}
          <Unlock currency={currency} missing={discount.missing} />
        </>
      )}
    </p>
  );
}

function Unlock({
  currency,
  missing,
}: {
  currency: Cart["currency"];
  missing: number | null;
}) {
  if (missing === null) {
    return m.cart_discount_not_applicable();
  }
  return missing
    ? m.cart_discount_missing_amount({ amount: formatPrice(missing, currency) })
    : m.cart_discount_missing_item();
}
