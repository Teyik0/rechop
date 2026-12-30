import type { cart as Cart } from "@rechop/server/modules/carts/model";
import { withIsoDays } from "@rechop/server/modules/locations/opening-hours";
import { focusFirstError, submitOnce } from "@rechop/ui/components/form";
import { standardSchema } from "@rechop/ui/lib/schema";
import { t } from "elysia";
import { LockIcon } from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useId, useMemo, useRef, useState } from "react";

import { SubmitButton, useAppForm } from "../../../components/form";
import { PlaceStatus, Week } from "../../../components/opening-hours";
import {
  countryName,
  formatPickup,
  formatPickupDay,
  formatPickupTime,
} from "../../../lib/format";
import { field as control, textLink } from "../../../lib/styles";
import { m } from "../../../paraglide/messages";
import { getLocale } from "../../../paraglide/runtime";
import type { Contact } from "./contact";
import { contactForm } from "./contact";
import { acceptedTerms, PrivacyNote, TermsLabel } from "./terms";

type Place = Cart["pickupLocations"][number];

const canCollect = ({ available, times }: Place) =>
  available && times.length > 0;

const timesOf = ({ times }: Place) =>
  times.map((time) => new Date(time).toISOString());

export function PickupForm({
  guest,
  leaving,
  name: known,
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
  name?: string;
  onContact: (typed: Contact) => void;
  onOrder: (
    collection: { at: Date; locationId: string },
    contact: Contact,
  ) => Promise<void>;
  onPick: (locationId: string) => void;
  picked: string | undefined;
  places: Place[];
  pricing: boolean;
  termsId: string;
}) {
  const place = places.find((one) => one.id === picked && canCollect(one));
  const [chosen, setChosen] = useState("");
  const times = place ? timesOf(place) : [];
  const gone = chosen !== "" && !times.includes(chosen);
  const at = gone ? undefined : chosen || times[0];
  const uiLocale = getLocale();
  const signedIn = !guest;
  const named = Boolean(known);
  const schema = useMemo(
    () =>
      standardSchema(
        t.Object({
          ...contactForm(uiLocale, signedIn, named),
          accepted: acceptedTerms(uiLocale, termsId),
        }),
      ),
    [named, signedIn, termsId, uiLocale],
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
      if (place && at) {
        setChosen(at);
        await onOrder(
          { at: new Date(at), locationId: place.id },
          { email, name },
        );
      }
    },
  });
  return (
    <form {...submitOnce(form)} className="grid max-w-[560px] gap-5" noValidate>
      <fieldset className="grid gap-3" disabled={leaving}>
        <legend className="text-label mb-3 uppercase">
          {m.checkout_pickup_places()}
        </legend>
        {places.map((one) => (
          <PlaceChoice
            checked={one.id === picked}
            key={one.id}
            onPick={(locationId) => {
              setChosen("");
              onPick(locationId);
            }}
            place={one}
          >
            {one === place ? (
              <TimeChoice at={at} onChoose={setChosen} place={place} />
            ) : null}
          </PlaceChoice>
        ))}
      </fieldset>
      {named ? null : (
        <form.AppField name="name">
          {(field) => (
            <field.TextField
              autoComplete="name"
              label={m.checkout_name_label()}
            />
          )}
        </form.AppField>
      )}
      {signedIn ? null : (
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
      )}
      <p className="text-mute text-[13px]">{m.checkout_pickup_note()}</p>
      <form.AppField name="accepted">
        {(field) => (
          <field.CheckboxField label={<TermsLabel />} value={termsId} />
        )}
      </form.AppField>
      <PrivacyNote />
      <SubmitButton disabled={!at || leaving || pricing}>
        <LockIcon aria-hidden="true" className="size-3.5 shrink-0" />
        {leaving ? m.checkout_redirecting() : m.checkout_pay()}
      </SubmitButton>
    </form>
  );
}

function TimeChoice({
  at,
  onChoose,
  place,
}: {
  at: string | undefined;
  onChoose: (at: string) => void;
  place: Place;
}) {
  const id = useId();
  const select = useRef<HTMLSelectElement>(null);
  const { timeZone } = place.hours;
  const times = timesOf(place);
  const [first = ""] = times;
  const gone = at === undefined;
  useEffect(() => {
    if (gone) {
      select.current?.focus();
    }
  }, [gone]);
  return (
    <div className="grid gap-1.5">
      <label className="text-label uppercase" htmlFor={id}>
        {m.checkout_pickup_time({
          day: formatPickupDay(at ?? first, timeZone),
        })}
      </label>
      <select
        aria-describedby={gone ? `${id}-gone` : undefined}
        aria-invalid={gone}
        className={`${control} aria-invalid:border-ember max-w-40 tabular-nums`}
        id={id}
        onChange={({ target }) => onChoose(target.value)}
        ref={select}
        value={at ?? ""}
      >
        {gone ? (
          <option disabled value="">
            {m.checkout_pickup_time_empty()}
          </option>
        ) : null}
        {times.map((time) => (
          <option key={time} value={time}>
            {formatPickupTime(time, timeZone)}
          </option>
        ))}
      </select>
      {gone ? (
        <p className="text-ember text-[13px]" id={`${id}-gone`} role="alert">
          {m.checkout_pickup_time_gone()}
        </p>
      ) : null}
    </div>
  );
}

function PlaceChoice({
  checked,
  children,
  onPick,
  place,
}: {
  checked: boolean;
  children: ReactNode;
  onPick: (locationId: string) => void;
  place: Place;
}) {
  const { address, available, id, instructions, name, times } = place;
  const selectable = canCollect(place);
  const open = useMemo(() => withIsoDays(place), [place]);
  return (
    <div
      className={`border bg-white p-4 ${checked ? "border-ink" : "border-ink/24"}`}
    >
      <label
        className={`grid grid-cols-[auto_minmax(0,1fr)] gap-x-3.5 ${selectable ? "cursor-pointer" : "cursor-not-allowed"}`}
      >
        <input
          checked={checked}
          className="accent-ink mt-1 size-4"
          disabled={!selectable}
          name="pickup"
          onChange={() => onPick(id)}
          type="radio"
          value={id}
        />
        <span
          className={`grid gap-1 text-sm ${selectable ? "" : "text-mute opacity-70"}`}
        >
          <span className="flex flex-wrap items-baseline justify-between gap-x-4">
            <span className="text-[17px]/[1.3] tracking-[-0.01em]">{name}</span>
            {available && times[0] ? (
              <span className="text-leaf">
                {m.checkout_pickup_ready({
                  time: formatPickup(times[0], place.hours.timeZone),
                })}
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
        {children}
        {selectable ? null : (
          <p className="text-ember text-[13px]">
            {(available
              ? m.checkout_pickup_closed
              : m.checkout_pickup_out_of_stock)()}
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
