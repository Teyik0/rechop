import { NETWORK_NAMES } from "@rechop/server/modules/carriers/constants";
import type { relayPoint } from "@rechop/server/modules/carriers/model";
import { recipient, relaySearch } from "@rechop/server/modules/carriers/model";
import type { checkoutBody } from "@rechop/server/modules/orders/model";
import { focusFirstError, submitOnce } from "@rechop/ui/components/form";
import { standardSchema } from "@rechop/ui/lib/schema";
import { t } from "elysia";
import { LockIcon, MapPinIcon } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { SubmitButton, useAppForm } from "../../../components/form";
import { Week } from "../../../components/opening-hours";
import { formatDistance } from "../../../lib/format";
import { ghost, textLink } from "../../../lib/styles";
import { m } from "../../../paraglide/messages";
import type { Locale } from "../../../paraglide/runtime";
import { getLocale } from "../../../paraglide/runtime";
import type { Contact } from "./contact";
import { emailField } from "./contact";
import type { RelaySearch } from "./relay-search";
import { acceptedTerms, PrivacyNote, TermsLabel } from "./terms";

const SHOWN = 6;

const keyOf = ({ code, network }: Pick<relayPoint, "code" | "network">) =>
  `${network}:${code}`;

const searchForm = (locale: Locale) =>
  standardSchema(
    t.Object({
      postalCode: {
        ...relaySearch.properties.postalCode,
        error: m.checkout_postal_code_error_fr({}, { locale }),
      },
      street: t.String({
        maxLength: 200,
        error: m.checkout_line2_error({}, { locale }),
      }),
    }),
  );

const recipientForm = (locale: Locale, signedIn: boolean, termsId: string) => {
  const { firstName, lastName, phone } = recipient.properties;
  return standardSchema(
    t.Object({
      firstName: {
        ...firstName,
        error: m.checkout_first_name_error({}, { locale }),
      },
      lastName: {
        ...lastName,
        error: m.checkout_last_name_error({}, { locale }),
      },
      phone: { ...phone, error: m.checkout_phone_error({}, { locale }) },
      email: emailField(locale, signedIn),
      accepted: acceptedTerms(locale, termsId),
    }),
  );
};

export function RelayForm({
  contact,
  leaving,
  name = "",
  onContact,
  onOrder,
  pricing,
  relays,
  termsId,
}: {
  contact: Contact | undefined;
  leaving: boolean;
  name?: string;
  onContact: (typed: Contact) => void;
  onOrder: (
    sent: Pick<checkoutBody, "delivery">,
    contact: Contact,
  ) => Promise<unknown>;
  pricing: boolean;
  relays: RelaySearch;
  termsId: string;
}) {
  const [picked, setPicked] = useState<string>();
  const [missing, setMissing] = useState(false);
  const { near, points } = relays;
  const point = points.find((one) => keyOf(one) === picked);
  return (
    <div className="grid max-w-[560px] gap-7">
      <SearchForm leaving={leaving} relays={relays} />
      {relays.error ? (
        <p className="text-ember text-[13px]" role="alert">
          {relays.error}
        </p>
      ) : null}
      {near && !relays.error && !points.length ? (
        <p className="text-[13px]" role="status">
          {m.checkout_relay_none()}
        </p>
      ) : null}
      {points.length ? (
        <Points
          key={JSON.stringify(near)}
          leaving={leaving}
          onPick={setPicked}
          picked={point && picked}
          points={points}
        />
      ) : null}
      {near && points.length ? (
        <RecipientForm
          contact={contact}
          leaving={leaving}
          name={contact?.name ?? name}
          onContact={onContact}
          onOrder={async (who, email) => {
            setMissing(!point);
            if (point) {
              const { code, network } = point;
              await onOrder(
                {
                  delivery: {
                    method: "RELAY",
                    point: { code, near, network },
                    recipient: who,
                  },
                },
                { email, name: `${who.firstName} ${who.lastName}` },
              );
            }
          }}
          ready={!(pricing || relays.pending)}
          refused={missing && !point ? m.checkout_relay_pick() : undefined}
          termsId={termsId}
        />
      ) : null}
    </div>
  );
}

function SearchForm({
  leaving,
  relays: { near, pending, search },
}: {
  leaving: boolean;
  relays: RelaySearch;
}) {
  const uiLocale = getLocale();
  const schema = useMemo(() => searchForm(uiLocale), [uiLocale]);
  const form = useAppForm({
    defaultValues: {
      postalCode: near?.postalCode ?? "",
      street: near?.street ?? "",
    },
    validators: { onSubmit: schema },
    onSubmitInvalid: focusFirstError,
    onSubmit: ({ value: { postalCode, street } }) => {
      const line = street.trim();
      search({ postalCode, ...(line && { street: line }) });
    },
  });
  return (
    <form {...submitOnce(form)} className="grid gap-5" noValidate role="search">
      <div className="grid gap-5 sm:grid-cols-[12rem_minmax(0,1fr)]">
        <form.AppField name="postalCode">
          {(field) => (
            <field.TextField
              autoComplete="shipping postal-code"
              inputMode="numeric"
              label={m.checkout_postal_code_label()}
              maxLength={5}
            />
          )}
        </form.AppField>
        <form.AppField name="street">
          {(field) => (
            <field.TextField
              autoComplete="shipping address-line1"
              label={m.checkout_relay_street_label()}
              placeholder={m.checkout_street_placeholder()}
            />
          )}
        </form.AppField>
      </div>
      <button
        className={`${ghost} w-full`}
        disabled={leaving || pending}
        type="submit"
      >
        {pending ? m.checkout_relay_searching() : m.checkout_relay_search()}
      </button>
    </form>
  );
}

function Points({
  leaving,
  onPick,
  picked,
  points,
}: {
  leaving: boolean;
  onPick: (key: string) => void;
  picked: string | undefined;
  points: relayPoint[];
}) {
  const [all, setAll] = useState(false);
  const shown = all
    ? points
    : points.filter((one, at) => at < SHOWN || keyOf(one) === picked);
  return (
    <fieldset className="grid gap-3" disabled={leaving}>
      <legend className="text-label mb-3 uppercase">
        {m.checkout_relay_points()}
      </legend>
      {shown.map((point) => (
        <PointChoice
          checked={keyOf(point) === picked}
          key={keyOf(point)}
          onPick={onPick}
          point={point}
        />
      ))}
      {shown.length < points.length ? (
        <button
          className={`${textLink} justify-self-start`}
          onClick={() => setAll(true)}
          type="button"
        >
          {m.checkout_relay_more({ count: points.length - shown.length })}
        </button>
      ) : null}
    </fieldset>
  );
}

function PointChoice({
  checked,
  onPick,
  point,
}: {
  checked: boolean;
  onPick: (key: string) => void;
  point: relayPoint;
}) {
  const { address, distance, name, network, position, week } = point;
  const key = keyOf(point);
  const map = `https://www.google.com/maps/search/?api=1&query=${position.latitude},${position.longitude}`;
  return (
    <div
      className={`border bg-white p-4 ${checked ? "border-ink" : "border-ink/24"}`}
    >
      <label className="grid cursor-pointer grid-cols-[auto_minmax(0,1fr)] gap-x-3.5">
        <input
          checked={checked}
          className="accent-ink mt-1 size-4"
          name="relay"
          onChange={() => onPick(key)}
          type="radio"
          value={key}
        />
        <span className="grid gap-1 text-sm">
          <span className="flex items-baseline justify-between gap-x-4">
            <span
              className="text-[17px]/[1.3] tracking-[-0.01em]"
              translate="no"
            >
              {name}
            </span>
            <span className="text-mute whitespace-nowrap tabular-nums">
              {formatDistance(distance)}
            </span>
          </span>
          <span className="text-leaf" translate="no">
            {NETWORK_NAMES[network]}
          </span>
          <span className="text-mute">
            {address.line1}, {address.postalCode} {address.city}
          </span>
        </span>
      </label>
      <div className="flex flex-wrap items-start gap-x-5 gap-y-2 pt-2 pl-[30px] text-sm">
        <a
          className={`${textLink} inline-flex items-center gap-1.5`}
          href={map}
          rel="noreferrer"
          target="_blank"
        >
          <MapPinIcon aria-hidden="true" className="size-3.5 shrink-0" />
          {m.checkout_relay_map()}
          <span className="sr-only">{name}</span>
        </a>
        <details className="open:basis-full">
          <summary className={`${textLink} cursor-pointer`}>
            {m.checkout_pickup_hours()}
          </summary>
          <div className="grid gap-4 pt-3">
            <Week
              place={{
                exceptions: [],
                hours: { timeZone: "Europe/Paris", week },
              }}
            />
          </div>
        </details>
      </div>
    </div>
  );
}

function RecipientForm({
  contact,
  leaving,
  name,
  onContact,
  onOrder,
  ready,
  refused,
  termsId,
}: {
  contact: Contact | undefined;
  leaving: boolean;
  name: string;
  onContact: (typed: Contact) => void;
  onOrder: (who: recipient, email: string) => Promise<void>;
  ready: boolean;
  refused: string | undefined;
  termsId: string;
}) {
  const uiLocale = getLocale();
  const signedIn = !contact;
  const schema = useMemo(
    () => recipientForm(uiLocale, signedIn, termsId),
    [signedIn, termsId, uiLocale],
  );
  const [first = "", ...last] = name.trim().split(" ");
  const form = useAppForm({
    defaultValues: {
      firstName: first,
      lastName: last.join(" "),
      phone: "",
      email: contact?.email ?? "",
      accepted: "",
    },
    validators: { onSubmit: schema },
    listeners: {
      onChange: ({ formApi }) => {
        if (contact) {
          onContact({ ...contact, email: formApi.state.values.email });
        }
      },
    },
    onSubmitInvalid: focusFirstError,
    onSubmit: async ({ value: { accepted: _, email, ...who } }) =>
      await onOrder(who, email),
  });
  const shared = contact?.email;
  useEffect(() => {
    if (shared !== undefined && form.getFieldValue("email") !== shared) {
      form.setFieldValue("email", shared);
    }
  }, [form, shared]);
  return (
    <form {...submitOnce(form)} className="grid gap-5" noValidate>
      <h2 className="text-label uppercase">{m.checkout_relay_recipient()}</h2>
      <div className="grid gap-5 sm:grid-cols-2">
        <form.AppField name="firstName">
          {(field) => (
            <field.TextField
              autoComplete="given-name"
              label={m.checkout_first_name_label()}
            />
          )}
        </form.AppField>
        <form.AppField name="lastName">
          {(field) => (
            <field.TextField
              autoComplete="family-name"
              label={m.checkout_last_name_label()}
            />
          )}
        </form.AppField>
      </div>
      <form.AppField name="phone">
        {(field) => (
          <field.TextField
            autoComplete="tel"
            inputMode="tel"
            label={m.checkout_phone_label()}
            placeholder="06 12 34 56 78"
            type="tel"
          />
        )}
      </form.AppField>
      <p className="text-mute text-[13px]">{m.checkout_relay_note()}</p>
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
      <form.AppField name="accepted">
        {(field) => (
          <field.CheckboxField label={<TermsLabel />} value={termsId} />
        )}
      </form.AppField>
      <PrivacyNote />
      {refused ? (
        <p className="text-ember text-[13px]" role="alert">
          {refused}
        </p>
      ) : null}
      <SubmitButton disabled={!ready || leaving}>
        <LockIcon aria-hidden="true" className="size-3.5 shrink-0" />
        {leaving ? m.checkout_redirecting() : m.checkout_pay()}
      </SubmitButton>
    </form>
  );
}
