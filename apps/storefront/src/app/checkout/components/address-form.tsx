import { ParaglideMessage } from "@inlang/paraglide-js-react";
import type { orderResult } from "@rechop/server/modules/orders/model";
import { shippingAddress } from "@rechop/server/modules/orders/model";
import {
  hasPostalCode,
  postalCodePattern,
} from "@rechop/server/modules/stores/constants";
import type { country } from "@rechop/server/modules/stores/model";
import { focusFirstError, submitOnce } from "@rechop/ui/components/form";
import { standardSchema } from "@rechop/ui/lib/schema";
import { useLocale } from "@teyik0/furin";
import { Link } from "@teyik0/furin/link";
import { t } from "elysia";
import { LockIcon } from "lucide-react";
import type { ReactNode } from "react";
import { useId, useMemo, useState } from "react";

import { CountrySelect } from "../../../components/country-select";
import { SubmitButton, useAppForm } from "../../../components/form";
import { api } from "../../../lib/api";
import { cartError, codeOf } from "../../../lib/cart";
import { countryName } from "../../../lib/format";
import { field as input, textLink } from "../../../lib/styles";
import { m } from "../../../paraglide/messages";
import type { Locale } from "../../../paraglide/runtime";
import { getLocale } from "../../../paraglide/runtime";
import { Street } from "./street";

const { city, line1, name, postalCode } = shippingAddress.properties;

const addressForm = (locale: Locale, shipped: country) =>
  standardSchema(
    t.Object({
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
      accepted: t.Boolean({
        const: true,
        error: m.checkout_terms_error({}, { locale }),
      }),
    }),
  );

const NOT_CART = [
  "ADDRESS_NOT_FOUND",
  "STRIPE_UNAVAILABLE",
  "PAYMENTS_NOT_READY",
  "STORE_NOT_READY",
  "CHECKOUT_IN_PROGRESS",
  "TERMS_CHANGED",
];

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

const legalLink =
  (to: "/privacy" | "/terms") =>
  ({ children }: { children?: ReactNode }) => (
    <Link className="underline underline-offset-3" target="_blank" to={to}>
      {children}
    </Link>
  );

export function AddressForm({
  countries,
  country: shipped,
  name: fullName,
  onCountry,
  pricing,
  saved: last,
  storeId,
  termsId: shownTermsId,
  expected,
}: {
  countries: country[];
  country: country;
  name?: string;
  onCountry: (country: country) => void;
  pricing: boolean;
  saved: orderResult["shippingAddress"];
  storeId: string;
  termsId: string;
  expected: {
    total: number;
    currency: orderResult["currency"];
    maxDays?: number;
  };
}) {
  const [failure, setFailure] = useState<{ error: string; fix: boolean }>();
  const [leaving, setLeaving] = useState(false);
  const [doubtful, setDoubtful] = useState<string>();
  const [termsId, setTermsId] = useState(shownTermsId);
  const locale = useLocale();
  const uiLocale = getLocale();
  const schema = useMemo(
    () => addressForm(uiLocale, shipped),
    [shipped, uiLocale],
  );
  const countryId = useId();
  const withPostalCode = hasPostalCode(shipped);
  const withRegion = WITH_REGION.has(shipped);
  const [saved] = useState(last?.country === shipped ? last : null);
  const form = useAppForm({
    defaultValues: {
      name: last?.name ?? fullName ?? "",
      line1: saved?.line1 ?? "",
      line2: saved?.line2 ?? "",
      postalCode: saved?.postalCode ?? "",
      city: saved?.city ?? "",
      region: saved?.region ?? "",
      accepted: false,
    },
    validators: { onSubmit: schema },
    onSubmitInvalid: focusFirstError,
    onSubmit: async ({ formApi, value: { accepted: _, ...value } }) => {
      const { line2, postalCode: typedCode, region, ...address } = value;
      const typed = JSON.stringify([shipped, value]);
      setFailure(undefined);
      const { data, error } = await api.stores({ storeId }).checkout.post(
        {
          shippingAddress: {
            ...address,
            postalCode: withPostalCode ? typedCode : "",
            ...(line2 ? { line2 } : {}),
            ...(withRegion && region ? { region } : {}),
            country: shipped,
          },
          expected,
          termsId,
          ...(doubtful === typed && { addressConfirmed: true }),
        },
        { query: { locale } },
      );
      if (error) {
        const code = codeOf(error.value);
        if (code === "ADDRESS_UNCONFIRMED") {
          setDoubtful(typed);
          return;
        }
        if (code === "TERMS_CHANGED" && "termsId" in error.value) {
          setTermsId(error.value.termsId);
          formApi.resetField("accepted");
        }
        setFailure({
          error: cartError(code),
          fix: code !== undefined && !NOT_CART.includes(code),
        });
        return;
      }
      if (!data.checkoutUrl) {
        setFailure({ error: cartError("STRIPE_UNAVAILABLE"), fix: false });
        return;
      }
      setLeaving(true);
      window.location.assign(data.checkoutUrl);
    },
  });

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
      <form.AppField name="line1">
        {(field) => (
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
        )}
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
        {expected.maxDays
          ? m.checkout_delivery_note({ days: expected.maxDays })
          : null}
      </p>
      <form.AppField name="accepted">
        {(field) => (
          <field.CheckboxField
            label={
              <ParaglideMessage
                markup={{ terms: legalLink("/terms") }}
                message={m.checkout_terms_label}
              />
            }
          />
        )}
      </form.AppField>
      <p className="text-mute text-[13px]">
        <ParaglideMessage
          markup={{ privacy: legalLink("/privacy") }}
          message={m.checkout_privacy_note}
        />
      </p>
      {failure ? (
        <p className="text-ember text-[13px]" role="alert">
          {failure.error}{" "}
          {failure.fix ? (
            <Link className={textLink} to="/cart">
              {m.checkout_fix_cart()}
            </Link>
          ) : null}
        </p>
      ) : null}
      <form.Subscribe
        selector={({ values: { accepted: _, ...values } }) =>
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
