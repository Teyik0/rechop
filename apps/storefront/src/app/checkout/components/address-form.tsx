import { ParaglideMessage } from "@inlang/paraglide-js-react";
import type { orderResult } from "@rechop/server/modules/orders/model";
import { shippingAddress } from "@rechop/server/modules/orders/model";
import { focusFirstError, submitOnce } from "@rechop/ui/components/form";
import { standardSchema } from "@rechop/ui/lib/schema";
import { useLocale } from "@teyik0/furin";
import { Link } from "@teyik0/furin/link";
import { t } from "elysia";
import { LockIcon } from "lucide-react";
import { useMemo, useState } from "react";

import { SubmitButton, useAppForm } from "../../../components/form";
import { api } from "../../../lib/api";
import { cartError, codeOf } from "../../../lib/cart";
import { textLink } from "../../../lib/styles";
import { m } from "../../../paraglide/messages";
import type { Locale } from "../../../paraglide/runtime";
import { getLocale } from "../../../paraglide/runtime";
import { Street } from "./street";

const { city, line1, name, postalCode } = shippingAddress.properties;

const addressForm = (locale: Locale) =>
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
        error: m.checkout_postal_code_error({}, { locale }),
      },
      city: { ...city, error: m.checkout_city_error({}, { locale }) },
    }),
  );

const NOT_CART = ["ADDRESS_NOT_FOUND", "STRIPE_UNAVAILABLE"];

export function AddressForm({
  mapsKey,
  name: fullName,
  saved,
  expected,
}: {
  mapsKey: string | null;
  name?: string;
  saved: orderResult["shippingAddress"];
  expected: { total: number; currency: orderResult["currency"] };
}) {
  const [failure, setFailure] = useState<{ error: string; fix: boolean }>();
  const [leaving, setLeaving] = useState(false);
  const [doubtful, setDoubtful] = useState<string>();
  const locale = useLocale();
  const uiLocale = getLocale();
  const schema = useMemo(() => addressForm(uiLocale), [uiLocale]);
  const form = useAppForm({
    defaultValues: {
      name: saved?.name ?? fullName ?? "",
      line1: saved?.line1 ?? "",
      line2: saved?.line2 ?? "",
      postalCode: saved?.postalCode ?? "",
      city: saved?.city ?? "",
    },
    validators: { onSubmit: schema },
    onSubmitInvalid: focusFirstError,
    onSubmit: async ({ value }) => {
      const { line2, ...address } = value;
      const typed = JSON.stringify(value);
      setFailure(undefined);
      const { data, error } = await api.account.cart.checkout.post({
        shippingAddress: {
          ...address,
          ...(line2 ? { line2 } : {}),
          country: "FR",
        },
        locale,
        expected,
        ...(doubtful === typed && { addressConfirmed: true }),
      });
      if (error) {
        const code = codeOf(error.value);
        if (code === "ADDRESS_UNCONFIRMED") {
          setDoubtful(typed);
          return;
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
    <form
      action={submitOnce(form)}
      className="grid max-w-[560px] gap-5"
      noValidate
    >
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
            errors={field.state.meta.errors}
            invalid={field.state.meta.isTouched && !field.state.meta.isValid}
            mapsKey={mapsKey}
            name={field.name}
            onBlur={field.handleBlur}
            onChange={field.handleChange}
            onPick={(picked) => {
              form.setFieldValue("line1", picked.line1);
              form.setFieldValue("postalCode", picked.postalCode);
              form.setFieldValue("city", picked.city);
            }}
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
        <form.AppField name="city">
          {(field) => (
            <field.TextField
              autoComplete="shipping address-level2"
              label={m.checkout_city_label()}
            />
          )}
        </form.AppField>
      </div>
      <p className="text-mute text-[13px]">{m.checkout_delivery_note()}</p>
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
        selector={({ values }) => JSON.stringify(values) === doubtful}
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
            <SubmitButton disabled={leaving}>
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
