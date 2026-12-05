import type { orderResult } from "@spice-world/server/modules/orders/model";
import { shippingAddress } from "@spice-world/server/modules/orders/model";
import { FieldError, FieldGroup } from "@spice-world/ui/components/field";
import {
  focusFirstError,
  SubmitButton,
  submitOnce,
  useAppForm,
} from "@spice-world/ui/components/form";
import { standardSchema } from "@spice-world/ui/lib/schema";
import { LockIcon } from "lucide-react";
import { useState } from "react";
import { Type } from "typebox";

import { api } from "../../../lib/api";
import { cartError } from "../../../lib/cart";
import { textLink } from "../../../lib/styles";
import { Street } from "./street";

const { city, line1, name, postalCode } = shippingAddress.properties;

const addressForm = standardSchema(
  Type.Object({
    name: { ...name, error: "Indiquez le nom du destinataire." },
    line1: { ...line1, error: "Indiquez le numéro et la rue." },
    line2: Type.String({ maxLength: 200, error: "200 caractères maximum." }),
    postalCode: { ...postalCode, error: "Indiquez le code postal." },
    city: { ...city, error: "Indiquez la ville." },
  }),
);

export function AddressForm({
  mapsKey,
  name: fullName,
  saved,
}: {
  mapsKey: string | null;
  name?: string;
  saved: orderResult["shippingAddress"];
}) {
  const [failure, setFailure] = useState<{ error: string; fix: boolean }>();
  const [leaving, setLeaving] = useState(false);
  const form = useAppForm({
    defaultValues: {
      name: saved?.name ?? fullName ?? "",
      line1: saved?.line1 ?? "",
      line2: saved?.line2 ?? "",
      postalCode: saved?.postalCode ?? "",
      city: saved?.city ?? "",
    },
    validators: { onSubmit: addressForm },
    onSubmitInvalid: focusFirstError,
    onSubmit: async ({ value: { line2, ...address } }) => {
      setFailure(undefined);
      const { data, error } = await api.account.cart.checkout.post({
        shippingAddress: {
          ...address,
          ...(line2 ? { line2 } : {}),
          country: "FR",
        },
      });
      if (error) {
        const code = "code" in error.value ? error.value.code : undefined;
        setFailure({
          error: cartError(code),
          fix: code !== undefined && code !== "STRIPE_UNAVAILABLE",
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
    <form action={submitOnce(form)} className="max-w-[560px]" noValidate>
      <FieldGroup>
        <form.AppField name="name">
          {(field) => (
            <field.TextField autoComplete="shipping name" label="Nom complet" />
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
              label="Complément (facultatif)"
              placeholder="Bâtiment, étage, code d’accès…"
            />
          )}
        </form.AppField>
        <div className="grid gap-[inherit] sm:grid-cols-[12rem_minmax(0,1fr)]">
          <form.AppField name="postalCode">
            {(field) => (
              <field.TextField
                autoComplete="shipping postal-code"
                inputMode="numeric"
                label="Code postal"
              />
            )}
          </form.AppField>
          <form.AppField name="city">
            {(field) => (
              <field.TextField
                autoComplete="shipping address-level2"
                label="Ville"
              />
            )}
          </form.AppField>
        </div>
        <p className="text-muted-foreground text-[13px]">
          Livraison en France uniquement, expédiée sous 48&nbsp;h.
        </p>
        {failure ? (
          <FieldError>
            {failure.error}{" "}
            {failure.fix ? (
              <a className={textLink} href="/panier">
                Corriger le panier
              </a>
            ) : null}
          </FieldError>
        ) : null}
        <SubmitButton disabled={leaving} size="lg">
          <LockIcon aria-hidden="true" data-icon="inline-start" />
          {leaving ? "Redirection vers Stripe…" : "Payer avec Stripe"}
        </SubmitButton>
      </FieldGroup>
    </form>
  );
}
