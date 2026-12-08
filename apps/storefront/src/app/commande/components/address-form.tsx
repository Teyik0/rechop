import type { languageCode } from "@spice-world/server/modules/locales/model";
import type { orderResult } from "@spice-world/server/modules/orders/model";
import { shippingAddress } from "@spice-world/server/modules/orders/model";
import { focusFirstError, submitOnce } from "@spice-world/ui/components/form";
import { standardSchema } from "@spice-world/ui/lib/schema";
import { t } from "elysia";
import { LockIcon } from "lucide-react";
import { useState } from "react";

import { SubmitButton, useAppForm } from "../../../components/form";
import { api } from "../../../lib/api";
import { cartError, codeOf } from "../../../lib/cart";
import { textLink } from "../../../lib/styles";
import { Street } from "./street";

const { city, line1, name, postalCode } = shippingAddress.properties;

const addressForm = standardSchema(
  t.Object({
    name: { ...name, error: "Indiquez le nom du destinataire." },
    line1: { ...line1, error: "Indiquez le numéro et la rue." },
    line2: t.String({ maxLength: 200, error: "200 caractères maximum." }),
    postalCode: {
      ...postalCode,
      error: "Indiquez un code postal à 5 chiffres.",
    },
    city: { ...city, error: "Indiquez la ville." },
  }),
);

const NOT_CART = ["ADDRESS_NOT_FOUND", "STRIPE_UNAVAILABLE"];

export function AddressForm({
  locale,
  mapsKey,
  name: fullName,
  saved,
}: {
  locale: languageCode;
  mapsKey: string | null;
  name?: string;
  saved: orderResult["shippingAddress"];
}) {
  const [failure, setFailure] = useState<{ error: string; fix: boolean }>();
  const [leaving, setLeaving] = useState(false);
  const [doubtful, setDoubtful] = useState<string>();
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
      <div className="grid gap-5 sm:grid-cols-[12rem_minmax(0,1fr)]">
        <form.AppField name="postalCode">
          {(field) => (
            <field.TextField
              autoComplete="shipping postal-code"
              inputMode="numeric"
              label="Code postal"
              maxLength={5}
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
      <p className="text-mute text-[13px]">
        Livraison en France uniquement, expédiée sous 48&nbsp;h.
      </p>
      {failure ? (
        <p className="text-ember text-[13px]" role="alert">
          {failure.error}{" "}
          {failure.fix ? (
            <a className={textLink} href="/panier">
              Corriger le panier
            </a>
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
                <b className="font-medium">
                  Nous n’avons pas pu vérifier cette adresse.
                </b>{" "}
                Corrigez-la si besoin, ou confirmez qu’elle est exacte.
              </p>
            ) : null}
            <SubmitButton disabled={leaving}>
              <LockIcon aria-hidden="true" className="size-3.5 shrink-0" />
              {(leaving && "Redirection vers Stripe…") ||
                (confirming
                  ? "Confirmer l’adresse et payer"
                  : "Payer avec Stripe")}
            </SubmitButton>
          </>
        )}
      </form.Subscribe>
    </form>
  );
}
