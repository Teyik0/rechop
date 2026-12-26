import type { cart as Cart } from "@rechop/server/modules/carts/model";
import { withIsoDays } from "@rechop/server/modules/locations/opening-hours";
import { focusFirstError, submitOnce } from "@rechop/ui/components/form";
import { standardSchema } from "@rechop/ui/lib/schema";
import { t } from "elysia";
import { LockIcon } from "lucide-react";
import { useMemo, useState } from "react";

import { SubmitButton, useAppForm } from "../../../components/form";
import { PlaceStatus, Week } from "../../../components/opening-hours";
import { countryName } from "../../../lib/format";
import { textLink } from "../../../lib/styles";
import { m } from "../../../paraglide/messages";
import { getLocale } from "../../../paraglide/runtime";
import type { Contact } from "./contact";
import { contactForm } from "./contact";
import { acceptedTerms, PrivacyNote, TermsLabel } from "./terms";

export function PickupForm({
  guest,
  leaving,
  onContact,
  onOrder,
  onPick,
  picked,
  places,
  pricing,
  termsId,
}: {
  guest: Contact | undefined;
  leaving: boolean;
  onContact: (typed: Contact) => void;
  onOrder: (
    locationId: string,
    contact: Contact,
  ) => Promise<string | undefined>;
  onPick: (locationId: string) => void;
  picked: string | undefined;
  places: Cart["pickupLocations"];
  pricing: boolean;
  termsId: string;
}) {
  const ready = places.some(({ available, id }) => available && id === picked);
  const uiLocale = getLocale();
  const signedIn = !guest;
  const schema = useMemo(
    () =>
      standardSchema(
        t.Object({
          ...contactForm(uiLocale, signedIn),
          accepted: acceptedTerms(uiLocale, termsId),
        }),
      ),
    [signedIn, termsId, uiLocale],
  );
  const [typed] = useState(guest);
  const form = useAppForm({
    defaultValues: {
      email: typed?.email ?? "",
      name: typed?.name ?? "",
      accepted: "",
    },
    validators: { onSubmit: schema },
    listeners: {
      onChange: ({ formApi }) => {
        if (typed) {
          const { email, name } = formApi.state.values;
          onContact({ email, name });
        }
      },
    },
    onSubmitInvalid: focusFirstError,
    onSubmit: async ({ value: { email, name } }) => {
      if (picked) {
        await onOrder(picked, { email, name });
      }
    },
  });
  return (
    <form {...submitOnce(form)} className="grid max-w-[560px] gap-5" noValidate>
      <fieldset className="grid gap-3" disabled={leaving}>
        <legend className="text-label mb-3 uppercase">
          {m.checkout_pickup_places()}
        </legend>
        {places.map((place) => (
          <PlaceChoice
            checked={place.id === picked}
            key={place.id}
            onPick={onPick}
            place={place}
          />
        ))}
      </fieldset>
      {signedIn ? null : (
        <>
          <form.AppField name="name">
            {(field) => (
              <field.TextField
                autoComplete="name"
                label={m.checkout_name_label()}
              />
            )}
          </form.AppField>
          <form.AppField name="email">
            {(field) => (
              <field.TextField
                autoComplete="email"
                hint={m.checkout_email_hint()}
                label={m.checkout_email_label()}
                type="email"
              />
            )}
          </form.AppField>
        </>
      )}
      <p className="text-mute text-[13px]">{m.checkout_pickup_note()}</p>
      <form.AppField name="accepted">
        {(field) => (
          <field.CheckboxField label={<TermsLabel />} value={termsId} />
        )}
      </form.AppField>
      <PrivacyNote />
      <SubmitButton disabled={!ready || leaving || pricing}>
        <LockIcon aria-hidden="true" className="size-3.5 shrink-0" />
        {leaving ? m.checkout_redirecting() : m.checkout_pay()}
      </SubmitButton>
    </form>
  );
}

function PlaceChoice({
  checked,
  onPick,
  place,
}: {
  checked: boolean;
  onPick: (locationId: string) => void;
  place: Cart["pickupLocations"][number];
}) {
  const { address, available, id, instructions, name, readyHours } = place;
  const open = useMemo(() => withIsoDays(place), [place]);
  return (
    <div
      className={`border bg-white p-4 ${checked ? "border-ink" : "border-ink/24"}`}
    >
      <label
        className={`grid grid-cols-[auto_minmax(0,1fr)] gap-x-3.5 ${available ? "cursor-pointer" : "cursor-not-allowed"}`}
      >
        <input
          checked={checked}
          className="accent-ink mt-1 size-4"
          disabled={!available}
          name="pickup"
          onChange={() => onPick(id)}
          type="radio"
          value={id}
        />
        <span
          className={`grid gap-1 text-sm ${available ? "" : "text-mute opacity-70"}`}
        >
          <span className="flex flex-wrap items-baseline justify-between gap-x-4">
            <span className="text-[17px]/[1.3] tracking-[-0.01em]">{name}</span>
            {available ? (
              <span className="text-leaf">
                {m.checkout_pickup_ready({ hours: readyHours })}
              </span>
            ) : null}
          </span>
          <span className="text-mute">
            {[
              address.line1,
              address.line2,
              `${address.postalCode} ${address.city}`.trim(),
              countryName(address.country),
            ]
              .filter(Boolean)
              .join(", ")}
          </span>
        </span>
      </label>
      <div className="grid gap-2 pt-2 pl-[30px] text-sm">
        {available ? null : (
          <p className="text-ember text-[13px]">
            {m.checkout_pickup_out_of_stock()}
          </p>
        )}
        <PlaceStatus place={open} />
        {checked && instructions ? (
          <p className="text-mute wrap-anywhere whitespace-pre-line">
            {instructions}
          </p>
        ) : null}
        <details>
          <summary className={`${textLink} cursor-pointer`}>
            {m.checkout_pickup_hours()}
          </summary>
          <div className="grid gap-4 pt-3">
            <Week place={open} />
          </div>
        </details>
      </div>
    </div>
  );
}
