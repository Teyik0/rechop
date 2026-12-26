import type { cart as Cart } from "@rechop/server/modules/carts/model";
import type { languageCode } from "@rechop/server/modules/locales/model";
import type {
  checkoutBody,
  deliveryAddress,
  DeliveryMethod,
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
import {
  blocker,
  Perishable,
  relayPrice,
  Totals,
} from "../../cart/components/summary";
import { AddressForm } from "./address-form";
import type { Contact } from "./contact";
import { PickupForm } from "./pickup-form";
import { RelayForm } from "./relay-form";
import { useRelaySearch } from "./relay-search";

const NOT_CART = [
  "ADDRESS_NOT_FOUND",
  "RELAY_LIMIT_REACHED",
  "RELAY_NOT_OFFERED",
  "RELAY_POINT_GONE",
  "RELAY_UNAVAILABLE",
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

const TITLES: Record<DeliveryMethod, () => string> = {
  HOME: m.checkout_title,
  PICKUP: m.checkout_pickup_title,
  RELAY: m.common_relay,
};

type Destination =
  | { country: country; delivery: "HOME" }
  | { delivery: "PICKUP"; locationId: string }
  | { delivery: "RELAY" };

interface Failed {
  error: string;
  fix: boolean;
}

const refusalOf = (method: DeliveryMethod, { pickup, relay }: Cart) => {
  if (method === "PICKUP" && !pickup) {
    return cartError("PICKUP_NOT_OFFERED");
  }
  return method === "RELAY" && !relay
    ? cartError("RELAY_NOT_OFFERED")
    : undefined;
};

const nearOf = (saved: deliveryAddress | null) =>
  saved?.country === "FR"
    ? { city: saved.city, postalCode: saved.postalCode, street: saved.line1 }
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
  const [method, setMethod] = useState<DeliveryMethod>(
    shipped ? "HOME" : "PICKUP",
  );
  const [error, setError] = useState<string>();
  const [failure, setFailure] = useState<Failed>();
  const [leaving, setLeaving] = useState(false);
  const [pending, start] = useTransition();
  const [contact, setContact] = useState(
    signedIn ? undefined : { email: "", name: "" },
  );
  const latest = useRef(0);
  const priced = useRef({ method, place, shipped });
  const relays = useRelaySearch(storeId);
  const blocked = pending ? null : blocker(cart);
  const places = cart.pickupLocations;
  const inStock = places.filter(({ available }) => available);
  const nearest = inStock.find(({ times }) => times.length)?.id;

  const price = (to: Destination) => {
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
        setMethod(priced.current.method);
        setError(cartError(codeOf(failed.value)));
        return;
      }
      setCart(data);
      const at = data.pickup?.id;
      setPlace(at);
      priced.current = {
        method: to.delivery,
        place: at,
        shipped: to.delivery === "HOME" ? to.country : priced.current.shipped,
      };
      setError(refusalOf(to.delivery, data));
      if (to.delivery === "HOME") {
        rememberCountry(to.country);
      }
    });
  };

  const shipTo = (chosen: country) => {
    setShipped(chosen);
    setMethod("HOME");
    price({ country: chosen, delivery: "HOME" });
  };
  const collectAt = (locationId: string) => {
    setPlace(locationId);
    setMethod("PICKUP");
    price({ delivery: "PICKUP", locationId });
  };
  const sendToRelay = () => {
    setMethod("RELAY");
    price({ delivery: "RELAY" });
    relays.open(nearOf(saved));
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
    if (code === "RELAY_NOT_OFFERED") {
      sendToRelay();
      return code;
    }
    if (code === "RELAY_POINT_GONE" && relays.near) {
      relays.search(relays.near);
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
            {TITLES[method]()}
          </h1>
        </header>
        <Methods
          cart={cart}
          chosen={method}
          disabled={leaving}
          onHome={shipped && (() => shipTo(shipped))}
          onPickup={nearest ? () => collectAt(nearest) : undefined}
          onRelay={cart.relay ? sendToRelay : undefined}
        />
        {error ? (
          <p className="text-ember text-[13px]" role="alert">
            {error}
          </p>
        ) : null}
        {shipped ? (
          <Activity mode={method === "HOME" ? "visible" : "hidden"}>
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
        {cart.relay ? (
          <Activity mode={method === "RELAY" ? "visible" : "hidden"}>
            <RelayForm
              contact={contact}
              leaving={leaving}
              name={name}
              onContact={setContact}
              onOrder={order}
              pricing={pending || Boolean(blocked)}
              relays={relays}
              termsId={termsId}
            />
          </Activity>
        ) : null}
        {method === "PICKUP" ? (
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
        <Refused blocked={error ? null : blocked} failure={failure} />
      </div>
      <Recap cart={cart} pending={pending} />
    </section>
  );
}

function Recap({ cart, pending }: { cart: Cart; pending: boolean }) {
  return (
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
  );
}

function Refused({
  blocked,
  failure,
}: {
  blocked: string | null;
  failure?: Failed;
}) {
  const refused = failure ?? (blocked ? { error: blocked, fix: true } : null);
  if (!refused) {
    return null;
  }
  return (
    <p className="text-ember text-[13px]" role="alert">
      {refused.error}{" "}
      {refused.fix ? (
        <Link className={textLink} to="/cart">
          {m.checkout_fix_cart()}
        </Link>
      ) : null}
    </p>
  );
}

function Methods({
  cart,
  chosen,
  disabled,
  onHome,
  onPickup,
  onRelay,
}: {
  cart: Cart;
  chosen: DeliveryMethod;
  disabled: boolean;
  onHome: (() => void) | undefined;
  onPickup: (() => void) | undefined;
  onRelay: (() => void) | undefined;
}) {
  const inStock = cart.pickupLocations.some(({ available }) => available);
  const refusal = inStock
    ? m.checkout_pickup_closed
    : m.checkout_pickup_out_of_stock;
  const options = [
    {
      hint: m.checkout_home_hint(),
      label: m.checkout_home(),
      method: "HOME" as const,
      offered: Boolean(onHome),
      onChoose: onHome,
    },
    {
      hint: cart.relay ? relayPrice(cart) : m.checkout_relay_not_offered(),
      label: m.common_relay(),
      method: "RELAY" as const,
      offered: Boolean(onRelay),
      onChoose: onRelay,
    },
    {
      hint: (onPickup ? m.checkout_pickup_hint : refusal)(),
      label: m.common_pickup(),
      method: "PICKUP" as const,
      offered: cart.pickupLocations.length > 0,
      onChoose: onPickup,
    },
  ].filter(({ method, offered }) => offered || method === chosen);
  if (options.length < 2) {
    return null;
  }
  return (
    <fieldset className="max-w-[560px]" disabled={disabled}>
      <legend className="sr-only">{m.checkout_delivery_choice()}</legend>
      <div
        className={`grid gap-3 ${options.length > 2 ? "sm:grid-cols-3" : "grid-cols-2"}`}
      >
        {options.map(({ hint, label, method, onChoose }) => (
          <Method
            checked={method === chosen}
            hint={hint}
            key={method}
            label={label}
            onChoose={onChoose}
          />
        ))}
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
