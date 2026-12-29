import { itemKey } from "@rechop/sdk";
import type { cart as Cart } from "@rechop/server/modules/carts/model";
import type {
  checkoutBody,
  deliveryAddress,
} from "@rechop/server/modules/orders/model";
import type { country } from "@rechop/server/modules/stores/model";
import { Link } from "@teyik0/furin/link";
import { Activity } from "react";

import { countOf, itemOf } from "../../../lib/cart";
import { formatPrice } from "../../../lib/format";
import { textLink } from "../../../lib/styles";
import { m } from "../../../paraglide/messages";
import { blocker, Perishable, Totals } from "../../cart/components/summary";
import { AddressForm } from "./address-form";
import type { Contact } from "./contact";
import { PickupForm } from "./pickup-form";

const NOT_CART = new Set([
  "ADDRESS_NOT_FOUND",
  "STRIPE_UNAVAILABLE",
  "PAYMENTS_NOT_READY",
  "STORE_NOT_READY",
  "CHECKOUT_IN_PROGRESS",
  "CHECKOUT_LIMIT_REACHED",
  "ORDER_NOT_REPLACEABLE",
  "PICKUP_NOT_OFFERED",
  "TERMS_CHANGED",
  "CART_EMPTY",
  "NETWORK_ERROR",
  "TOO_MANY_REQUESTS",
  "UNEXPECTED_ANSWER",
  "NOT_IN_BROWSER",
  "NO_DELIVERY",
  "NO_PICKUP_TIME",
  "SHIPPING_ADDRESS_REQUIRED",
  "TERMS_NOT_ACCEPTED",
]);

export interface Failure {
  error: string;
  fix: boolean;
}

export const failureOf = (code: string | undefined, error: string) => ({
  error,
  fix: code !== undefined && !NOT_CART.has(code),
});

export type Sent = Pick<checkoutBody, "addressConfirmed" | "delivery">;

export function Checkout({
  cart,
  collecting,
  contact,
  countries,
  error,
  failure,
  leaving,
  name,
  onCollect,
  onContact,
  onOrder,
  onShip,
  pending,
  place,
  saved,
  shipped,
  termsId,
  unconfirmed,
}: {
  cart: Cart;
  collecting: boolean;
  contact: Contact | undefined;
  countries: country[];
  error: string | undefined;
  failure: Failure | undefined;
  leaving: boolean;
  name?: string;
  onCollect: (locationId: string) => void;
  onContact: (typed: Contact) => void;
  onOrder: (sent: Sent, typed: Contact) => Promise<void>;
  onShip: (country: country) => void;
  pending: boolean;
  place: string | undefined;
  saved: deliveryAddress | null;
  shipped: country | undefined;
  termsId: string;
  unconfirmed: boolean;
}) {
  const blocked = pending ? null : blocker(cart);
  const places = cart.pickupLocations;
  const inStock = places.filter(({ available }) => available);
  const nearest = inStock.find(({ times }) => times.length)?.id;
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
            onCollect={nearest ? () => onCollect(nearest) : undefined}
            onShip={() => onShip(shipped)}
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
              onContact={onContact}
              onCountry={onShip}
              onOrder={onOrder}
              pricing={pending || Boolean(blocked)}
              saved={saved}
              termsId={termsId}
              unconfirmed={unconfirmed}
            />
          </Activity>
        ) : null}
        {collecting ? (
          <PickupForm
            guest={contact}
            leaving={leaving}
            name={name}
            onContact={onContact}
            onOrder={(collection, typed) =>
              onOrder({ delivery: { method: "PICKUP", ...collection } }, typed)
            }
            onPick={onCollect}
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
              key={line.giftOf ?? line.id ?? itemKey(itemOf(line))}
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
