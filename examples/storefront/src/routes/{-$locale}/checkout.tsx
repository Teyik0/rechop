import { createFileRoute, Link } from "@tanstack/react-router";
import type { FormEvent, ReactNode } from "react";
import { useId } from "react";

import { PickupPlaces } from "../../components/pickup-places";
import {
  blockedText,
  LineList,
  RemoveCode,
  Totals,
} from "../../components/summary";
import type { Typed } from "../../lib/checkout";
import { useCheckout } from "../../lib/checkout";
import { countryName } from "../../lib/format";
import { readLegal } from "../../lib/legal";
import type { Country } from "../../lib/rechop";
import { useShop } from "../../lib/shop";
import { refusalOf, textsOf } from "../../lib/texts";

export const Route = createFileRoute("/{-$locale}/checkout")({
  loader: async ({ context: { locale } }) => {
    const { terms } = await readLegal(locale);
    return { termsId: terms?.id ?? null };
  },
  head: ({ match }) => ({
    meta: [
      {
        title: `${textsOf(match.context.locale).checkoutTitle} · ${match.context.store.name}`,
      },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: Checkout,
});

const typedIn = (form: HTMLFormElement): Typed => {
  const data = new FormData(form);
  const text = (name: string) => String(data.get(name) ?? "").trim();
  const line2 = text("line2");
  return {
    email: text("email"),
    name: text("name"),
    address: {
      name: text("name"),
      line1: text("line1"),
      ...(line2 && { line2 }),
      postalCode: text("postalCode"),
      city: text("city"),
    },
  };
};

function Checkout() {
  const { prefix, texts } = useShop();
  const checkout = useCheckout(Route.useLoaderData().termsId);
  const { leaving, pending, problem, quote, refusal, removed } = checkout;

  if (!(quote || pending)) {
    return (
      <div className="grid justify-items-start gap-4">
        <h1 className="text-4xl">{texts.checkoutTitle}</h1>
        {removed ? <p className="text-danger">{texts.lineRemoved}</p> : null}
        <p role={problem ? "alert" : undefined}>
          {problem ? refusalOf(texts, problem) : texts.cartEmpty}
        </p>
        <RemoveCode />
        <Link className="button" params={{ locale: prefix }} to="/{-$locale}">
          {texts.keepShopping}
        </Link>
      </div>
    );
  }

  const blocked = quote ? blockedText(texts, quote) : null;
  const alert = refusal ?? blocked;
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    checkout.order(typedIn(event.currentTarget));
  };
  return (
    <div className="grid items-start gap-10 md:grid-cols-[minmax(0,1fr)_360px]">
      <form className="grid gap-6" onSubmit={submit}>
        <h1 className="text-4xl sm:text-5xl">{texts.checkoutTitle}</h1>
        {removed ? (
          <p className="text-danger" role="status">
            {texts.lineRemoved}
          </p>
        ) : null}
        <Methods checkout={checkout} />
        <fieldset className="grid gap-4" disabled={leaving}>
          <Field label={texts.name}>
            {(id) => (
              <input
                autoComplete="name"
                className="field"
                id={id}
                maxLength={200}
                name="name"
                required
              />
            )}
          </Field>
          <Field hint={texts.emailHint} label={texts.email}>
            {(id) => (
              <input
                autoComplete="email"
                className="field"
                id={id}
                maxLength={254}
                name="email"
                required
                type="email"
              />
            )}
          </Field>
        </fieldset>
        {checkout.method === "HOME" ? (
          <AddressFields checkout={checkout} />
        ) : (
          <PickupPlaces
            at={checkout.at}
            disabled={leaving}
            onPick={checkout.collectAt}
            onTime={checkout.setAt}
            picked={quote?.pickup?.id}
            places={quote?.pickupLocations ?? []}
          />
        )}
        <Consent checkout={checkout} />
        {alert ? (
          <p className="text-danger" role="alert">
            {alert}
          </p>
        ) : null}
        <button
          className="button w-fit"
          disabled={leaving || pending || Boolean(blocked) || !quote}
          type="submit"
        >
          {payLabel(texts, checkout)}
        </button>
      </form>
      <aside
        aria-busy={pending}
        className="border-line bg-card grid gap-5 rounded-(--radius-box) border p-5 max-md:order-first md:sticky md:top-6"
      >
        {quote ? (
          <>
            <LineList quote={quote} />
            <Totals quote={quote} />
          </>
        ) : (
          <p className="text-mute">{texts.loading}</p>
        )}
        <Link
          className="link text-sm"
          params={{ locale: prefix }}
          to="/{-$locale}/cart"
        >
          {texts.editCart}
        </Link>
      </aside>
    </div>
  );
}

type CheckoutState = ReturnType<typeof useCheckout>;

const payLabel = (
  texts: ReturnType<typeof useShop>["texts"],
  { confirming, leaving }: CheckoutState,
) => {
  if (leaving) {
    return texts.leaving;
  }
  return confirming ? texts.addressConfirm : texts.pay;
};

function Methods({ checkout }: { checkout: CheckoutState }) {
  const { texts } = useShop();
  const { countries, leaving, method, quote } = checkout;
  const places = quote?.pickupLocations ?? [];
  const open = places.filter(
    ({ available, times }) => available && times.length,
  );
  if (!quote) {
    return null;
  }
  if (!(countries.length || places.length)) {
    return (
      <p className="text-danger" role="alert">
        {texts.noDelivery}
      </p>
    );
  }
  if (!(countries.length && places.length)) {
    return null;
  }
  return (
    <fieldset className="grid grid-cols-2 gap-3" disabled={leaving}>
      <legend className="sr-only">{texts.shipping}</legend>
      <Choice
        checked={method === "HOME"}
        hint={
          quote.shipping ? texts.homeHint(quote.shipping.maxDays) : undefined
        }
        label={texts.home}
        onChoose={() => checkout.setMethod("HOME")}
      />
      <Choice
        checked={method === "PICKUP"}
        disabled={!open.length}
        hint={open.length ? texts.pickupHint : texts.pickupClosed}
        label={texts.pickup}
        onChoose={() => checkout.collectAt(checkout.place ?? open[0]?.id)}
      />
    </fieldset>
  );
}

function AddressFields({ checkout }: { checkout: CheckoutState }) {
  const { locale, texts } = useShop();
  const { countries, leaving, shipTo } = checkout;
  return (
    <fieldset className="grid gap-4" disabled={leaving}>
      {countries.length > 1 ? (
        <Field label={texts.country}>
          {(id) => (
            <select
              autoComplete="shipping country"
              className="field"
              id={id}
              onChange={(event) =>
                checkout.setCountry(event.target.value as Country)
              }
              value={shipTo}
            >
              {countries.map((code) => (
                <option key={code} value={code}>
                  {countryName(code, locale)}
                </option>
              ))}
            </select>
          )}
        </Field>
      ) : null}
      <Field label={texts.line1}>
        {(id) => (
          <input
            autoComplete="shipping address-line1"
            className="field"
            id={id}
            maxLength={200}
            name="line1"
            required
          />
        )}
      </Field>
      <Field label={texts.line2}>
        {(id) => (
          <input
            autoComplete="shipping address-line2"
            className="field"
            id={id}
            maxLength={200}
            name="line2"
          />
        )}
      </Field>
      <div className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-4">
        <Field label={texts.postalCode}>
          {(id) => (
            <input
              autoComplete="shipping postal-code"
              className="field"
              id={id}
              maxLength={16}
              name="postalCode"
              required
            />
          )}
        </Field>
        <Field label={texts.city}>
          {(id) => (
            <input
              autoComplete="shipping address-level2"
              className="field"
              id={id}
              maxLength={200}
              name="city"
              required
            />
          )}
        </Field>
      </div>
    </fieldset>
  );
}

function Consent({ checkout }: { checkout: CheckoutState }) {
  const { prefix, texts } = useShop();
  return (
    <div className="grid gap-2">
      <label className="flex items-start gap-3">
        <input
          checked={checkout.accepted}
          className="accent-brand mt-1 size-4"
          disabled={checkout.leaving}
          name="accepted"
          onChange={(event) => checkout.setAccepted(event.target.checked)}
          required
          type="checkbox"
        />
        <span>
          {texts.acceptTerms}
          <Link
            className="link"
            params={{ locale: prefix }}
            target="_blank"
            to="/{-$locale}/terms"
          >
            {texts.acceptTermsLink}
          </Link>
          .
        </span>
      </label>
      <p className="text-mute text-sm">
        {texts.privacyNote}
        <Link
          className="link"
          params={{ locale: prefix }}
          target="_blank"
          to="/{-$locale}/privacy"
        >
          {texts.privacy}
        </Link>
        .
      </p>
    </div>
  );
}

function Field({
  children,
  hint,
  label,
}: {
  children: (id: string) => ReactNode;
  hint?: string;
  label: string;
}) {
  const id = useId();
  return (
    <div className="grid gap-1.5">
      <label className="text-sm font-semibold" htmlFor={id}>
        {label}
      </label>
      {children(id)}
      {hint ? <span className="text-mute text-sm">{hint}</span> : null}
    </div>
  );
}

function Choice({
  checked,
  disabled = false,
  hint,
  label,
  onChoose,
}: {
  checked: boolean;
  disabled?: boolean;
  hint?: string;
  label: string;
  onChoose: () => void;
}) {
  return (
    <label className="border-line bg-card has-checked:border-ink grid cursor-pointer grid-cols-[auto_1fr] gap-x-3 rounded-(--radius-box) border p-4 has-checked:ring-1 has-disabled:cursor-not-allowed has-disabled:opacity-60">
      <input
        checked={checked}
        className="accent-brand mt-1"
        disabled={disabled}
        name="method"
        onChange={onChoose}
        type="radio"
      />
      <span>
        <span className="block font-semibold">{label}</span>
        {hint ? <span className="text-mute block text-sm">{hint}</span> : null}
      </span>
    </label>
  );
}
