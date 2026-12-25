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
import { cartError, codeOf, countOf } from "../../../lib/cart";
import { formatPrice } from "../../../lib/format";
import { rememberCountry } from "../../../lib/shipping";
import { textLink } from "../../../lib/styles";
import { m } from "../../../paraglide/messages";
import { blocker, Totals } from "../../cart/components/summary";
import { AddressForm } from "./address-form";
import { PickupForm } from "./pickup-form";

const NOT_CART = [
  "ADDRESS_NOT_FOUND",
  "STRIPE_UNAVAILABLE",
  "PAYMENTS_NOT_READY",
  "STORE_NOT_READY",
  "CHECKOUT_IN_PROGRESS",
  "TERMS_CHANGED",
];

export function Checkout({
  countries,
  initial,
  locale,
  name,
  saved,
  storeId,
  termsId: shownTermsId,
}: {
  countries: country[];
  initial: Cart;
  locale: languageCode;
  name?: string;
  saved: deliveryAddress | null;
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
  const latest = useRef(0);
  const priced = useRef({ collecting, place, shipped });
  const blocked = pending ? null : blocker(cart);
  const places = cart.pickupLocations;
  const nearest = places.find(({ available }) => available)?.id;

  const price = (
    to: { country: country } | { delivery: "PICKUP"; locationId: string },
  ) => {
    latest.current += 1;
    const read = latest.current;
    setFailure(undefined);
    start(async () => {
      const { data, error: failed } = await api
        .stores({ storeId })
        .cart.get({ query: { ...to, locale } });
      if (read !== latest.current) {
        return;
      }
      if (failed) {
        setShipped(priced.current.shipped);
        setPlace(priced.current.place);
        setCollecting(priced.current.collecting);
        setError(cartError());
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
    price({ country: chosen });
  };
  const collectAt = (locationId: string) => {
    setPlace(locationId);
    setCollecting(true);
    price({ delivery: "PICKUP", locationId });
  };

  const order = async (
    sent: Pick<checkoutBody, "addressConfirmed" | "delivery">,
  ) => {
    setFailure(undefined);
    const { data, error: refused } = await api
      .stores({ storeId })
      .checkout.post(
        {
          ...sent,
          termsId,
          expected: {
            total: cart.totalAmount,
            currency: cart.currency,
            ...(cart.pickup
              ? { readyHours: cart.pickup.readyHours }
              : { maxDays: cart.shipping?.maxDays }),
          },
        },
        { query: { locale } },
      );
    if (refused) {
      const code = codeOf(refused.value);
      if (code === "PICKUP_NOT_OFFERED" && sent.delivery?.method === "PICKUP") {
        collectAt(sent.delivery.locationId);
        return code;
      }
      if (code === "TERMS_CHANGED" && "termsId" in refused.value) {
        setTermsId(refused.value.termsId);
      }
      if (code !== "ADDRESS_UNCONFIRMED") {
        setFailure({
          error: cartError(code),
          fix: code !== undefined && !NOT_CART.includes(code),
        });
      }
      return code;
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
              countries={countries}
              country={shipped}
              leaving={leaving}
              maxDays={cart.shipping?.maxDays}
              name={name}
              onCountry={shipTo}
              onOrder={order}
              pricing={pending || Boolean(blocked)}
              saved={saved}
              termsId={termsId}
            />
          </Activity>
        ) : null}
        {collecting ? (
          <PickupForm
            leaving={leaving}
            onOrder={(locationId) =>
              order({ delivery: { method: "PICKUP", locationId } })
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
              key={line.giftOf ?? line.id ?? line.variantId}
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
}: {
  collecting: boolean;
  disabled: boolean;
  onCollect: (() => void) | undefined;
  onShip: () => void;
}) {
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
          hint={
            onCollect
              ? m.checkout_pickup_hint()
              : m.checkout_pickup_out_of_stock()
          }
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
