import { ParaglideMessage } from "@inlang/paraglide-js-react";
import type { deliveryAddress } from "@rechop/server/modules/orders/model";
import { shippingAddress } from "@rechop/server/modules/orders/model";
import {
  hasPostalCode,
  postalCodePattern,
} from "@rechop/server/modules/stores/constants";
import type { country } from "@rechop/server/modules/stores/model";
import { focusFirstError, submitOnce } from "@rechop/ui/components/form";
import { standardSchema } from "@rechop/ui/lib/schema";
import { t } from "elysia";
import { LockIcon } from "lucide-react";
import { useEffect, useId, useMemo, useState } from "react";

import { CountrySelect } from "../../../components/country-select";
import { SubmitButton, useAppForm } from "../../../components/form";
import { countryName } from "../../../lib/format";
import { field as input } from "../../../lib/styles";
import { m } from "../../../paraglide/messages";
import type { Locale } from "../../../paraglide/runtime";
import { getLocale } from "../../../paraglide/runtime";
import type { Sent } from "./checkout";
import type { Contact } from "./contact";
import { emailField } from "./contact";
import { Street } from "./street";
import { acceptedTerms, PrivacyNote, TermsLabel } from "./terms";

const { city, line1, name, postalCode } = shippingAddress.properties;

const addressForm = (
  locale: Locale,
  shipped: country,
  signedIn: boolean,
  termsId: string,
) =>
  standardSchema(
    t.Object({
      email: emailField(locale, signedIn),
      name: { ...name, error: m.checkout_name_error({}, { locale }) },
      line1: { ...line1, error: m.checkout_street_error({}, { locale }) },
      line2: t.String({
        maxLength: 200,
        error: m.checkout_line2_error({}, { locale }),
      }),
      postalCode: {
        ...postalCode,
        pattern: postalCodePattern(shipped),
        error:
          shipped === "FR"
            ? m.checkout_postal_code_error_fr({}, { locale })
            : m.checkout_postal_code_error({}, { locale }),
      },
      city: { ...city, error: m.checkout_city_error({}, { locale }) },
      region: t.String({
        maxLength: 200,
        error: m.checkout_line2_error({}, { locale }),
      }),
      accepted: acceptedTerms(locale, termsId),
    }),
  );

const WITH_REGION = new Set<country>([
  "AR",
  "AU",
  "BR",
  "CA",
  "CN",
  "ES",
  "IE",
  "IN",
  "IT",
  "JP",
  "MX",
  "MY",
  "US",
]);

export function AddressForm({
  contact,
  countries,
  country: shipped,
  leaving,
  maxDays,
  name: fullName,
  onCountry,
  onContact,
  onOrder,
  pricing,
  saved: last,
  termsId,
  unconfirmed,
}: {
  contact: Contact | undefined;
  countries: country[];
  country: country;
  leaving: boolean;
  maxDays?: number;
  name?: string;
  onCountry: (country: country) => void;
  onContact: (typed: Contact) => void;
  onOrder: (sent: Sent, contact: Contact) => Promise<void>;
  pricing: boolean;
  saved: deliveryAddress | null;
  termsId: string;
  unconfirmed: boolean;
}) {
  const signedIn = !contact;
  const [submitted, setSubmitted] = useState<string>();
  const [doubtful, setDoubtful] = useState<string>();
  if (unconfirmed && submitted !== doubtful) {
    setDoubtful(submitted);
  }
  const uiLocale = getLocale();
  const schema = useMemo(
    () => addressForm(uiLocale, shipped, signedIn, termsId),
    [shipped, signedIn, termsId, uiLocale],
  );
  const countryId = useId();
  const withPostalCode = hasPostalCode(shipped);
  const withRegion = WITH_REGION.has(shipped);
  const [saved] = useState(last?.country === shipped ? last : null);
  const form = useAppForm({
    defaultValues: {
      email: "",
      name: last?.name ?? fullName ?? "",
      line1: saved?.line1 ?? "",
      line2: saved?.line2 ?? "",
      postalCode: saved?.postalCode ?? "",
      city: saved?.city ?? "",
      region: saved?.region ?? "",
      accepted: "",
    },
    validators: { onSubmit: schema },
    listeners: {
      onChange: ({ formApi }) => {
        if (contact) {
          const { email, name: typedName } = formApi.state.values;
          onContact({ email, name: typedName });
        }
      },
    },
    onSubmitInvalid: focusFirstError,
    onSubmit: async ({ value: { accepted: _, email, ...value } }) => {
      const { line2, postalCode: typedCode, region, ...address } = value;
      const typed = JSON.stringify([shipped, value]);
      setSubmitted(typed);
      await onOrder(
        {
          delivery: {
            method: "HOME",
            address: {
              ...address,
              postalCode: withPostalCode ? typedCode : "",
              ...(line2 ? { line2 } : {}),
              ...(withRegion && region ? { region } : {}),
              country: shipped,
            },
          },
          ...(doubtful === typed && { addressConfirmed: true }),
        },
        { email, name: value.name },
      );
    },
  });

  useEffect(() => {
    if (!contact) {
      return;
    }
    for (const field of ["email", "name"] as const) {
      if (form.getFieldValue(field) !== contact[field]) {
        form.setFieldValue(field, contact[field]);
      }
    }
  }, [contact, form]);

  return (
    <form {...submitOnce(form)} className="grid max-w-[560px] gap-5" noValidate>
      {countries.length > 1 ? (
        <div className="grid content-start gap-1.5">
          <label className="text-label uppercase" htmlFor={countryId}>
            {m.checkout_country_label()}
          </label>
          <CountrySelect
            autoComplete="shipping country"
            className={`${input} w-full`}
            countries={countries}
            disabled={leaving}
            id={countryId}
            name="country"
            onCountry={onCountry}
            value={shipped}
          />
        </div>
      ) : null}
      <form.AppField name="name">
        {(field) => (
          <field.TextField
            autoComplete="shipping name"
            label={m.checkout_name_label()}
          />
        )}
      </form.AppField>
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
      <form.AppField name="line1">
        {(field) =>
          signedIn ? (
            <Street
              country={shipped}
              errors={field.state.meta.errors}
              invalid={field.state.meta.isTouched && !field.state.meta.isValid}
              key={shipped}
              name={field.name}
              onBlur={field.handleBlur}
              onPick={(picked) => {
                form.setFieldValue("line1", picked.line1);
                form.setFieldValue("postalCode", picked.postalCode);
                form.setFieldValue("city", picked.city);
                form.setFieldValue("region", picked.region);
              }}
              onValueChange={field.handleChange}
              value={field.state.value}
            />
          ) : (
            <field.TextField
              autoComplete="shipping address-line1"
              label={m.checkout_street_label()}
              placeholder={m.checkout_street_placeholder()}
            />
          )
        }
      </form.AppField>
      <form.AppField name="line2">
        {(field) => (
          <field.TextField
            autoComplete="shipping address-line2"
            label={m.checkout_line2_label()}
            placeholder={m.checkout_line2_placeholder()}
          />
        )}
      </form.AppField>
      <div
        className={`grid gap-5 ${withPostalCode ? "sm:grid-cols-[12rem_minmax(0,1fr)]" : ""}`}
      >
        {withPostalCode ? (
          <form.AppField name="postalCode">
            {(field) => (
              <field.TextField
                autoComplete="shipping postal-code"
                inputMode={shipped === "FR" ? "numeric" : undefined}
                label={m.checkout_postal_code_label()}
                maxLength={16}
              />
            )}
          </form.AppField>
        ) : null}
        <form.AppField name="city">
          {(field) => (
            <field.TextField
              autoComplete="shipping address-level2"
              label={m.checkout_city_label()}
            />
          )}
        </form.AppField>
      </div>
      {withRegion ? (
        <form.AppField name="region">
          {(field) => (
            <field.TextField
              autoComplete="shipping address-level1"
              label={m.checkout_region_label()}
            />
          )}
        </form.AppField>
      ) : null}
      <p className="text-mute text-[13px]">
        {countries.length > 1
          ? null
          : `${m.checkout_delivery_only({ country: countryName(shipped) })} `}
        {maxDays ? m.checkout_delivery_note({ days: maxDays }) : null}
      </p>
      <form.AppField name="accepted">
        {(field) => (
          <field.CheckboxField label={<TermsLabel />} value={termsId} />
        )}
      </form.AppField>
      <PrivacyNote />
      <form.Subscribe
        selector={({ values: { accepted: _, email: __, ...values } }) =>
          JSON.stringify([shipped, values]) === doubtful
        }
      >
        {(confirming) => (
          <>
            {confirming ? (
              <p
                className="border-ochre border-l-2 pl-3 text-[13px]"
                role="alert"
              >
                <ParaglideMessage
                  markup={{
                    b: ({ children }) => (
                      <b className="font-medium">{children}</b>
                    ),
                  }}
                  message={m.checkout_address_unconfirmed}
                />
              </p>
            ) : null}
            <SubmitButton disabled={leaving || pricing}>
              <LockIcon aria-hidden="true" className="size-3.5 shrink-0" />
              {(leaving && m.checkout_redirecting()) ||
                (confirming ? m.checkout_confirm_and_pay() : m.checkout_pay())}
            </SubmitButton>
          </>
        )}
      </form.Subscribe>
    </form>
  );
}
