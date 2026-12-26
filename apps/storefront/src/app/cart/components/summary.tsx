import { ParaglideMessage } from "@inlang/paraglide-js-react";
import type { cart as Cart } from "@rechop/server/modules/carts/model";
import type { languageCode } from "@rechop/server/modules/locales/model";
import type { country } from "@rechop/server/modules/stores/model";
import { Link } from "@teyik0/furin/link";
import { LockIcon } from "lucide-react";
import type { ReactNode } from "react";
import { useActionState } from "react";

import { CountrySelect } from "../../../components/country-select";
import { TaxLines } from "../../../components/tax-lines";
import { api } from "../../../lib/api";
import {
  CART_CHANGE,
  cartError,
  codeOf,
  guestCart,
  saveGuestCode,
} from "../../../lib/cart";
import { countryName, formatPickup, formatPrice } from "../../../lib/format";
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

export const blocker = (cart: Cart) => {
  if (!cart.blockedBy) {
    return null;
  }
  if (cart.lines.some(({ issue }) => issue)) {
    return m.cart_blocked_issues();
  }
  if (!(cart.shipping || cart.pickup)) {
    return m.cart_blocked_shipping();
  }
  if (cart.pickup && !cart.pickup.times.length) {
    return m.cart_blocked_pickup_closed();
  }
  if (cart.discount?.problem && !codeOutranked(cart)) {
    return cart.discount.missing === null
      ? m.cart_blocked_discount_remove()
      : m.cart_blocked_discount_complete();
  }
  return m.cart_blocked();
};

export function CheckoutLink({
  cart,
  children,
  pending,
}: {
  cart: Cart;
  children: ReactNode;
  pending: boolean;
}) {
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
  countries,
  freeFrom,
  locale,
  onCountry,
  pending,
  signedIn,
  storeId,
}: {
  cart: Cart;
  countries: country[];
  freeFrom: number | null;
  locale: languageCode;
  onCountry: (country: country) => void;
  pending: boolean;
  signedIn: boolean;
  storeId: string;
}) {
  const blocked = blocker(cart);
  const next = nextFreeShipping(cart, freeFrom);
  return (
    <aside
      aria-labelledby="recap"
      className="fog bg-night text-soft grid gap-6 p-6 md:sticky md:top-6 md:self-start md:p-8"
    >
      <h2 className="text-label text-pebble uppercase" id="recap">
        {m.cart_summary_title()}
      </h2>
      <Shipping cart={cart} missing={next?.missingAmount} />
      <Promotions
        currency={cart.currency}
        promotions={cart.promotions.filter((promotion) => promotion !== next)}
      />
      <Discount
        currency={cart.currency}
        discount={cart.discount}
        key={cart.discount?.code}
        locale={locale}
        outranked={codeOutranked(cart)}
        signedIn={signedIn}
        storeId={storeId}
      />
      {cart.relay ? (
        <p className="text-[13px]">
          {cart.relay.amount
            ? m.cart_relay_offered({ amount: relayPrice(cart) })
            : m.cart_relay_offered_free()}
        </p>
      ) : null}
      <Collected cart={cart} />
      {countries.length > (cart.shipping ? 1 : 0) ? (
        <div className="grid gap-1.5">
          <label
            className="text-label text-pebble uppercase"
            htmlFor="livraison-pays"
          >
            {m.cart_shipping_country()}
          </label>
          <CountrySelect
            className={`${field} text-ink w-full`}
            countries={countries}
            id="livraison-pays"
            onCountry={onCountry}
            value={cart.shipping?.country ?? ""}
          />
        </div>
      ) : null}
      <Totals cart={cart} ready={readyFrom(cart)} />
      <Perishable lines={cart.lines} />
      <div className="grid gap-2.5">
        {blocked ? (
          <p className={alert} id="bloque" role="status">
            {blocked}
          </p>
        ) : null}
        <CheckoutLink cart={cart} pending={pending}>
          <LockIcon aria-hidden="true" className="size-3.5 shrink-0" />
          {m.cart_checkout()}
        </CheckoutLink>
        <p className="text-pebble text-[13px]">
          {(cart.lines.every(({ perishable }) => perishable)
            ? m.cart_checkout_secure
            : m.cart_checkout_note)()}
        </p>
        {signedIn ? null : (
          <p className="text-pebble text-[13px]">
            <ParaglideMessage
              markup={{
                signIn: accountLink("/sign-in?returnTo=/cart"),
                signUp: accountLink("/sign-up?returnTo=/cart"),
              }}
              message={m.cart_guest_note}
            />
          </p>
        )}
      </div>
    </aside>
  );
}

const accountLink =
  (to: "/sign-in?returnTo=/cart" | "/sign-up?returnTo=/cart") =>
  ({ children }: { children?: ReactNode }) => (
    <Link className="text-soft underline underline-offset-3" to={to}>
      {children}
    </Link>
  );

function Collected({ cart }: { cart: Cart }) {
  const places = cart.pickupLocations.filter(({ available }) => available);
  return cart.shipping && places.length ? (
    <p className="text-[13px]">
      {m.cart_pickup_offered({
        places: places.map(({ name }) => name).join(", "),
      })}
    </p>
  ) : null;
}

export function Perishable({ lines }: Pick<Cart, "lines">) {
  const names = lines.flatMap(({ perishable, productName }) =>
    perishable ? [productName] : [],
  );
  return names.length ? (
    <p className="text-pebble text-[13px]">
      {m.cart_perishable({ names: [...new Set(names)].join(", ") })}
    </p>
  ) : null;
}

const readyFrom = ({ pickup: place }: Cart) => {
  const [first] = place?.times ?? [];
  return place && first
    ? m.checkout_pickup_ready({
        time: formatPickup(first, place.hours.timeZone),
      })
    : undefined;
};

export function Totals({ cart, ready }: { cart: Cart; ready?: string }) {
  const { method, note, place } = shippingLabel(cart, ready);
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
      <dt>
        {method}{" "}
        {place || note ? (
          <span className="text-pebble">
            {place}
            <span className="block text-[13px]">{note}</span>
          </span>
        ) : null}
      </dt>
      <dd className="text-right">{shippingText(cart)}</dd>
      <dt className="text-label text-pebble mt-3 self-end uppercase">
        {cart.taxScheme === "DOMESTIC"
          ? m.cart_total_incl_tax()
          : m.cart_total()}
      </dt>
      <dd className="text-[40px]/none mt-3 text-right font-light tracking-[-0.03em]">
        {formatPrice(cart.totalAmount, cart.currency)}
      </dd>
      <TaxLines
        className="text-pebble text-[13px]"
        currency={cart.currency}
        taxes={cart.taxes}
        taxScheme={cart.taxScheme}
      />
    </dl>
  );
}

export const relayPrice = ({ currency, relay }: Cart) =>
  relay?.amount ? formatPrice(relay.amount, currency) : m.cart_shipping_free();

function shippingLabel(
  { deliveryMethod, pickup, shipping }: Cart,
  ready?: string,
) {
  if (pickup) {
    return { method: m.common_pickup(), note: ready, place: pickup.name };
  }
  const note = shipping && m.checkout_delivery_note({ days: shipping.maxDays });
  return deliveryMethod === "RELAY"
    ? { method: m.common_relay(), note, place: null }
    : {
        method: m.cart_shipping(),
        note,
        place: shipping && countryName(shipping.country),
      };
}

function shippingText({ currency, pickup, shipping, shippingAmount }: Cart) {
  if (pickup) {
    return m.common_pickup_free();
  }
  if (!shipping) {
    return m.cart_shipping_none();
  }
  return shippingAmount
    ? formatPrice(shippingAmount, currency)
    : m.cart_shipping_free();
}

const nextFreeShipping = (
  { discountAmount, promotions, shipping, subtotalAmount }: Cart,
  freeFrom: number | null,
) =>
  shipping && freeFrom !== null
    ? promotions.find(
        ({ code, kind, missingAmount, missingQuantity, status }) =>
          kind === "FREE_SHIPPING" &&
          status === "almost" &&
          code === null &&
          !missingQuantity &&
          missingAmount === freeFrom - (subtotalAmount - discountAmount),
      )
    : undefined;

function Shipping({ cart, missing }: { cart: Cart; missing?: number | null }) {
  if (!(cart.shipping && (missing || !cart.shippingAmount))) {
    return null;
  }
  const amount = cart.subtotalAmount - cart.discountAmount;
  const progress = missing
    ? Math.min(99, Math.floor((amount / (amount + missing)) * 100))
    : 100;
  return (
    <div className="grid gap-2">
      <p className="text-[13px]">
        {missing ? (
          <ParaglideMessage
            inputs={{ remaining: formatPrice(missing, cart.currency) }}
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

const keepAccountCode = async (
  storeId: string,
  locale: languageCode,
  code: string | null = null,
) => {
  const { error } = await api
    .stores({ storeId })
    .cart.patch({ discountCode: code }, { query: { locale } });
  return error ? cartError(codeOf(error.value)) : undefined;
};

const keepGuestCode = async (
  storeId: string,
  locale: languageCode,
  code?: string,
) => {
  if (!code) {
    return saveGuestCode(null) ? undefined : cartError();
  }
  const guest = await guestCart();
  if (!guest) {
    return cartError();
  }
  const { data, error } = await api
    .stores({ storeId })
    .cart.quote.post({ ...guest, discountCode: code }, { query: { locale } });
  if (error) {
    return cartError(codeOf(error.value));
  }
  const { discount } = data;
  if (discount?.problem && discount.missing === null && !codeOutranked(data)) {
    return cartError("DISCOUNT_NOT_APPLICABLE");
  }
  return saveGuestCode(code) ? undefined : cartError();
};

function Discount({
  currency,
  discount,
  locale,
  outranked,
  signedIn,
  storeId,
}: {
  currency: Cart["currency"];
  discount: Cart["discount"];
  locale: languageCode;
  outranked: boolean;
  signedIn: boolean;
  storeId: string;
}) {
  const [state, submit, pending] = useActionState<
    { draft?: string; error?: string },
    FormData
  >(async (_, form) => {
    const typed = form.get("code");
    const draft = typeof typed === "string" ? typed : undefined;
    const error = signedIn
      ? await keepAccountCode(storeId, locale, draft)
      : await keepGuestCode(storeId, locale, draft);
    if (error) {
      return { draft, error };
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
  const { missing } = discount;
  const problem = () => {
    if (outranked) {
      return m.cart_discount_outranked();
    }
    if (missing === null) {
      return m.cart_error_discount_not_applicable();
    }
    return `${m.cart_discount_kept()} ${
      missing
        ? m.cart_discount_missing_amount({
            amount: formatPrice(missing, currency),
          })
        : m.cart_discount_missing_item()
    }`;
  };
  return <p className={alert}>{problem()}</p>;
}
