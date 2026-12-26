import type { cart as Cart } from "@rechop/server/modules/carts/model";
import type { languageCode } from "@rechop/server/modules/locales/model";
import type {
  checkoutBody,
  deliveryAddress,
} from "@rechop/server/modules/orders/model";
import type { country } from "@rechop/server/modules/stores/model";
import { Link } from "@teyik0/furin/link";
import { Activity, useRef, useState, useTransition } from "react";

import { api } from "../../../lib/api";
import {
  cartError,
  codeOf,
  countOf,
  guestCart,
  itemKey,
  saveGuestOrder,
} from "../../../lib/cart";
import { formatPrice } from "../../../lib/format";
import { rememberCountry } from "../../../lib/shipping";
import { textLink } from "../../../lib/styles";
import { m } from "../../../paraglide/messages";
import { blocker, Perishable, Totals } from "../../cart/components/summary";
import { AddressForm } from "./address-form";
import type { Contact } from "./contact";
import { PickupForm } from "./pickup-form";

const NOT_CART = [
  "ADDRESS_NOT_FOUND",
  "STRIPE_UNAVAILABLE",
  "PAYMENTS_NOT_READY",
  "STORE_NOT_READY",
  "CHECKOUT_IN_PROGRESS",
  "CHECKOUT_LIMIT_REACHED",
  "ORDER_NOT_REPLACEABLE",
  "TERMS_CHANGED",
];

const newTerms = (body: unknown) =>
  typeof body === "object" &&
  body !== null &&
  "termsId" in body &&
  typeof body.termsId === "string"
    ? body.termsId
    : undefined;

export function Checkout({
  countries,
  initial,
  locale,
  name,
  saved,
  signedIn,
  storeId,
  termsId: shownTermsId,
}: {
  countries: country[];
  initial: Cart;
  locale: languageCode;
  name?: string;
  saved: deliveryAddress | null;
  signedIn: boolean;
  storeId: string;
  termsId: string;
}) {
  const [cart, setCart] = useState(initial);
  const [termsId, setTermsId] = useState(shownTermsId);
  const [shipped, setShipped] = useState(initial.shipping?.country);
  const [place, setPlace] = useState(initial.pickup?.id);
  const [collecting, setCollecting] = useState(!shipped);
  const [error, setError] = useState<string>();
  const [failure, setFailure] = useState<{ error: string; fix: boolean }>();
  const [leaving, setLeaving] = useState(false);
  const [pending, start] = useTransition();
  const [contact, setContact] = useState(
    signedIn ? undefined : { email: "", name: "" },
  );
  const latest = useRef(0);
  const priced = useRef({ collecting, place, shipped });
  const blocked = pending ? null : blocker(cart);
  const places = cart.pickupLocations;
  const inStock = places.filter(({ available }) => available);
  const nearest = inStock.find(({ times }) => times.length)?.id;

  const price = (
    to:
      | { country: country; delivery: "HOME" }
      | { delivery: "PICKUP"; locationId: string },
  ) => {
    latest.current += 1;
    const read = latest.current;
    setFailure(undefined);
    start(async () => {
      const shop = api.stores({ storeId });
      const query = { ...to, locale };
      const guest = signedIn ? undefined : await guestCart();
      const { data, error: failed } = guest
        ? await shop.cart.quote.post(guest, { query })
        : await shop.cart.get({ query });
      if (read !== latest.current) {
        return;
      }
      if (failed) {
        setShipped(priced.current.shipped);
        setPlace(priced.current.place);
        setCollecting(priced.current.collecting);
        setError(cartError(codeOf(failed.value)));
        return;
      }
      setCart(data);
      const at = data.pickup?.id;
      setPlace(at);
      if ("country" in to) {
        priced.current = {
          collecting: false,
          place: at,
          shipped: to.country,
        };
        setError(undefined);
        rememberCountry(to.country);
      } else {
        priced.current = { ...priced.current, collecting: true, place: at };
        setError(at ? undefined : cartError("PICKUP_NOT_OFFERED"));
      }
    });
  };

  const shipTo = (chosen: country) => {
    setShipped(chosen);
    setCollecting(false);
    price({ country: chosen, delivery: "HOME" });
  };
  const collectAt = (locationId: string) => {
    setPlace(locationId);
    setCollecting(true);
    price({ delivery: "PICKUP", locationId });
  };

  const refuse = (body: unknown, delivery: checkoutBody["delivery"]) => {
    const code = codeOf(body);
    if (
      delivery?.method === "PICKUP" &&
      (code === "PICKUP_NOT_OFFERED" || code === "PICKUP_TIME_GONE")
    ) {
      collectAt(delivery.locationId);
      return code;
    }
    const inForce = newTerms(body);
    if (inForce) {
      setTermsId(inForce);
    }
    if (code === "ORDER_NOT_REPLACEABLE") {
      saveGuestOrder(null);
    }
    if (code !== "ADDRESS_UNCONFIRMED") {
      setFailure({
        error: cartError(code),
        fix: code !== undefined && !NOT_CART.includes(code),
      });
    }
    return code;
  };

  const order = async (
    sent: Pick<checkoutBody, "addressConfirmed" | "delivery">,
    typed: Contact,
  ) => {
    setFailure(undefined);
    const guest = signedIn ? undefined : await guestCart();
    if (!(signedIn || guest?.items.length)) {
      setFailure({ error: cartError(guest && "CART_EMPTY"), fix: false });
      return;
    }
    const site = `${window.location.origin}/${locale}`;
    const { data, error: refused } = await api
      .stores({ storeId })
      .checkout.post(
        {
          ...sent,
          ...(guest && { guest: { ...typed, ...guest } }),
          returnUrl: `${site}/checkout/success`,
          cancelUrl: `${site}/cart`,
          withdrawalUrl: `${site}/withdrawal`,
          termsId,
          expected: {
            total: cart.totalAmount,
            currency: cart.currency,
            ...(cart.pickup ? {} : { maxDays: cart.shipping?.maxDays }),
          },
        },
        { query: { locale } },
      );
    if (refused) {
      return refuse(refused.value, sent.delivery);
    }
    if (guest) {
      saveGuestOrder(data.order.id);
    }
    if (!data.checkoutUrl) {
      setFailure({ error: cartError("STRIPE_UNAVAILABLE"), fix: false });
      return;
    }
    setLeaving(true);
    window.location.assign(data.checkoutUrl);
  };

  return (
    <section
      aria-labelledby="titre"
      className="px-gutter grid gap-10 pt-30 md:grid-cols-[minmax(0,7fr)_minmax(320px,4fr)] md:gap-14 md:pt-36"
      data-header="ink"
    >
      <div className="grid content-start gap-8">
        <header className="border-ink grid gap-2 border-b pb-5">
          <p className="text-label uppercase opacity-80">{m.checkout_step()}</p>
          <h1
            className="text-[clamp(40px,6vw,72px)]/none font-light tracking-[-0.035em]"
            id="titre"
          >
            {collecting ? m.checkout_pickup_title() : m.checkout_title()}
          </h1>
        </header>
        {shipped && (places.length || collecting) ? (
          <Methods
            collecting={collecting}
            disabled={leaving}
            onCollect={nearest ? () => collectAt(nearest) : undefined}
            onShip={() => shipTo(shipped)}
            stocked={inStock.length > 0}
          />
        ) : null}
        {error ? (
          <p className="text-ember text-[13px]" role="alert">
            {error}
          </p>
        ) : null}
        {shipped ? (
          <Activity mode={collecting ? "hidden" : "visible"}>
            <AddressForm
              contact={contact}
              countries={countries}
              country={shipped}
              leaving={leaving}
              maxDays={cart.shipping?.maxDays}
              name={name}
              onContact={setContact}
              onCountry={shipTo}
              onOrder={order}
              pricing={pending || Boolean(blocked)}
              saved={saved}
              signedIn={signedIn}
              termsId={termsId}
            />
          </Activity>
        ) : null}
        {collecting ? (
          <PickupForm
            guest={contact}
            leaving={leaving}
            onContact={setContact}
            onOrder={(collection, typed) =>
              order({ delivery: { method: "PICKUP", ...collection } }, typed)
            }
            onPick={collectAt}
            picked={place}
            places={places}
            pricing={pending || Boolean(blocked)}
            termsId={termsId}
          />
        ) : null}
        {failure ? <Refused {...failure} /> : null}
        {blocked && !(failure || error) ? (
          <Refused error={blocked} fix />
        ) : null}
      </div>
      <aside
        aria-busy={pending}
        aria-labelledby="recap"
        className="fog bg-night text-soft grid gap-6 p-6 md:sticky md:top-6 md:self-start md:p-8"
      >
        <h2 className="text-label text-pebble uppercase" id="recap">
          {m.checkout_items({ count: countOf(cart.lines) })}
        </h2>
        <ul className="grid gap-2.5 text-[15px]">
          {cart.lines.map((line) => (
            <li
              className="grid grid-cols-[minmax(0,1fr)_auto] gap-4"
              key={line.giftOf ?? line.id ?? itemKey(line)}
            >
              <span>
                {line.productName}
                <span className="text-pebble">
                  {line.variantName ? ` · ${line.variantName}` : null} ×{" "}
                  {line.quantity}
                </span>
              </span>
              <span className="tabular-nums">
                {line.giftOf
                  ? m.cart_line_gift()
                  : formatPrice(line.totalPrice, cart.currency)}
              </span>
            </li>
          ))}
        </ul>
        <Totals cart={cart} />
        <Perishable lines={cart.lines} />
        <Link className={`${textLink} text-pebble`} to="/cart">
          {m.checkout_edit_cart()}
        </Link>
      </aside>
    </section>
  );
}

function Refused({ error, fix }: { error: string; fix: boolean }) {
  return (
    <p className="text-ember text-[13px]" role="alert">
      {error}{" "}
      {fix ? (
        <Link className={textLink} to="/cart">
          {m.checkout_fix_cart()}
        </Link>
      ) : null}
    </p>
  );
}

function Methods({
  collecting,
  disabled,
  onCollect,
  onShip,
  stocked,
}: {
  collecting: boolean;
  disabled: boolean;
  onCollect: (() => void) | undefined;
  onShip: () => void;
  stocked: boolean;
}) {
  const refusal = stocked
    ? m.checkout_pickup_closed
    : m.checkout_pickup_out_of_stock;
  return (
    <fieldset className="max-w-[560px]" disabled={disabled}>
      <legend className="sr-only">{m.checkout_delivery_choice()}</legend>
      <div className="grid grid-cols-2 gap-3">
        <Method
          checked={!collecting}
          hint={m.checkout_home_hint()}
          label={m.checkout_home()}
          onChoose={onShip}
        />
        <Method
          checked={collecting}
          hint={(onCollect ? m.checkout_pickup_hint : refusal)()}
          label={m.common_pickup()}
          onChoose={onCollect}
        />
      </div>
    </fieldset>
  );
}

function Method({
  checked,
  hint,
  label,
  onChoose,
}: {
  checked: boolean;
  hint: string;
  label: string;
  onChoose: (() => void) | undefined;
}) {
  return (
    <label
      className={`grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 border bg-white p-4 ${checked ? "border-ink" : "border-ink/24"} ${onChoose ? "cursor-pointer" : "cursor-not-allowed"}`}
    >
      <input
        checked={checked}
        className="accent-ink mt-1 size-4"
        disabled={!onChoose}
        name="delivery"
        onChange={onChoose}
        type="radio"
      />
      <span className={onChoose ? "" : "opacity-60"}>
        <span className="block tracking-[-0.01em]">{label}</span>
        <span className="text-mute block text-[13px]">{hint}</span>
      </span>
    </label>
  );
}
