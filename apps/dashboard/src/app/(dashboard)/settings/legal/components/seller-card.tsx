import { ParaglideMessage } from "@inlang/paraglide-js-react";
import { LEGAL_FORMS } from "@rechop/server/modules/legal/constants";
import * as LegalModel from "@rechop/server/modules/legal/model";
import { FRENCH_VAT_AREA } from "@rechop/server/modules/orders/constants";
import { FieldGroup, FieldLegend, FieldSet } from "@rechop/ui/components/field";
import {
  focusFirstError,
  SubmitButton,
  submitOnce,
  useAppForm,
} from "@rechop/ui/components/form";
import { standardSchema } from "@rechop/ui/lib/schema";
import { useRouter } from "@teyik0/furin/link";
import { t } from "elysia";
import { useCallback } from "react";
import { toast } from "sonner";

import { AddressField } from "../../../../../components/address-field";
import { AiFilled, useChatForm } from "../../../../../components/chat";
import { RequiredNote } from "../../../../../components/required-note";
import { SettingsCard } from "../../../../../components/settings-card";
import { toastProblem } from "../../../../../components/toaster";
import { api } from "../../../../../lib/api";
import { formatRate } from "../../../../../lib/format";
import { m } from "../../../../../paraglide/messages";
import {
  CAPITAL,
  CASH_REGISTER_RULE,
  formLabel,
  VAT_CHOICES,
  VAT_NUMBER,
} from "../constants";
import type { LegalForm } from "./legal-chat-form";
import { legalFormTool } from "./legal-chat-form";

const { properties } = LegalModel.identity;

const place = LegalModel.address.properties;
const mediation = LegalModel.mediator.properties;
const upTo = (max: number) =>
  t.With(t.String({ maxLength: max }), {
    error: () => m.rules_max_characters({ max }),
  });

const sellerForm = standardSchema(
  t.Object({
    legalName: t.With(properties.legalName, { error: m.rules_legal_name }),
    legalForm: properties.legalForm,
    shareCapital: t.String(),
    siren: t.With(LegalModel.siren, { error: m.rules_siren }),
    registry: t.With(properties.registry, { error: m.rules_registry }),
    vat: t.String(),
    vatNumber: t.String(),
    address: t.Object({
      line1: t.With(place.line1, { error: m.rules_street }),
      line2: upTo(200),
      postalCode: t.With(place.postalCode, {
        error: m.rules_french_postal_code,
      }),
      city: t.With(place.city, { error: m.rules_city }),
    }),
    email: t.With(properties.email, { error: m.rules_email }),
    phone: t.With(properties.phone, { error: m.rules_phone }),
    publisher: t.With(properties.publisher, { error: m.rules_person }),
    mediator: t.Object({
      name: t.With(mediation.name, { error: m.rules_mediator }),
      url: t.With(mediation.url, { error: m.rules_mediator_url }),
    }),
    packagingId: upTo(50),
  }),
);

type FormValues = Omit<
  LegalModel.sellerBody,
  "address" | "packagingId" | "shareCapital" | "vatExempt" | "vatNumber"
> & {
  address: Required<LegalModel.address>;
  packagingId: string;
  shareCapital: string;
  vat: string;
  vatNumber: string;
};

const valuesOf = (seller: LegalModel.seller | null): FormValues => ({
  legalName: seller?.legalName ?? "",
  legalForm: seller?.legalForm ?? "EI",
  shareCapital: String(seller?.shareCapital ?? ""),
  siren: seller?.siren ?? "",
  registry: seller?.registry ?? "",
  vat: seller && !seller.vatExempt ? "CHARGED" : "EXEMPT",
  vatNumber: seller?.vatNumber ?? "",
  address: {
    line1: "",
    postalCode: "",
    city: "",
    line2: "",
    ...seller?.address,
  },
  email: seller?.email ?? "",
  phone: seller?.phone ?? "",
  publisher: seller?.publisher ?? "",
  mediator: seller?.mediator ?? { name: "", url: "" },
  packagingId: seller?.packagingId ?? "",
});

const bodyOf = ({
  address: { line2, ...address },
  packagingId,
  shareCapital,
  vat,
  vatNumber,
  ...seller
}: FormValues): LegalModel.sellerBody => ({
  ...seller,
  address: { ...address, ...(line2.trim() && { line2 }) },
  packagingId: packagingId.trim() || null,
  shareCapital: seller.legalForm === "EI" ? null : Number(shareCapital),
  vatExempt: vat === "EXEMPT",
  vatNumber: vatNumber.trim() || null,
});

const vatNumberProblem = ({ siren, vat, vatNumber }: FormValues) => {
  if (!(vatNumber || vat === "CHARGED")) {
    return;
  }
  if (!VAT_NUMBER.test(vatNumber)) {
    return { message: m.rules_vat_number() };
  }
  return vatNumber === LegalModel.vatNumberOf(siren)
    ? undefined
    : { message: m.rules_vat_number_other() };
};

export function SellerCard({
  canManage,
  seller,
}: {
  canManage: boolean;
  seller: LegalModel.seller | null;
}) {
  const { refresh } = useRouter();
  const form = useAppForm({
    defaultValues: valuesOf(seller),
    validators: { onSubmit: sellerForm },
    onSubmitInvalid: focusFirstError,
    onSubmit: async ({ value }) => {
      const { error } = await api.seller.put(bodyOf(value), {
        headers: { "x-version": seller?.version ?? 0 },
      });
      if (error) {
        toastProblem(error.value);
        return;
      }
      toast.success(m.legal_saved());
      await refresh();
    },
  });

  const toForm = useCallback(
    ({
      address,
      mediator,
      packagingId,
      shareCapital,
      vatExempt,
      vatNumber,
      ...fields
    }: Partial<LegalForm>) => ({
      ...fields,
      ...(address && {
        address: { ...form.getFieldValue("address"), ...address },
      }),
      ...(mediator && {
        mediator: { ...form.getFieldValue("mediator"), ...mediator },
      }),
      ...(packagingId !== undefined && { packagingId: packagingId ?? "" }),
      ...(shareCapital !== undefined && {
        shareCapital: String(shareCapital ?? ""),
      }),
      ...(vatExempt !== undefined && { vat: vatExempt ? "EXEMPT" : "CHARGED" }),
      ...(vatNumber !== undefined && { vatNumber: vatNumber ?? "" }),
    }),
    [form],
  );
  const recap = useCallback(() => form.state.values, [form]);
  const aiFilled = useChatForm(form, {
    ...legalFormTool,
    toForm,
    recap,
    enabled: canManage,
  });
  const label = (text: string, field: keyof FormValues) => (
    <>
      {text}
      <AiFilled when={aiFilled.has(field)} />
    </>
  );

  return (
    <form {...submitOnce(form)} noValidate>
      <SettingsCard
        description={m.legal_business_note()}
        footer={
          canManage ? (
            <>
              <span>{m.legal_business_shown()}</span>
              <SubmitButton size="sm">{m.common_save()}</SubmitButton>
            </>
          ) : (
            <span>{m.legal_business_owner()}</span>
          )
        }
        title={m.legal_business()}
      >
        <fieldset className="border-t px-4 py-5" disabled={!canManage}>
          <FieldGroup>
            <RequiredNote />
            <FieldSet>
              <FieldLegend>{m.legal_identity()}</FieldLegend>
              <FieldGroup>
                <form.AppField name="legalForm">
                  {(field) => (
                    <field.SelectField
                      items={LEGAL_FORMS.map((value) => ({
                        label: formLabel(value),
                        value,
                      }))}
                      label={label(m.legal_form(), "legalForm")}
                      required
                    />
                  )}
                </form.AppField>
                <form.AppField name="legalName">
                  {(field) => (
                    <field.TextField
                      autoComplete="organization"
                      description={m.legal_name_note()}
                      label={label(m.legal_name(), "legalName")}
                      required
                    />
                  )}
                </form.AppField>
                <form.Subscribe
                  selector={({ values }) => values.legalForm !== "EI"}
                >
                  {(isCompany) =>
                    isCompany ? (
                      <form.AppField
                        name="shareCapital"
                        validators={{
                          onSubmit: ({ value }) =>
                            CAPITAL.test(value)
                              ? undefined
                              : {
                                  message: m.rules_share_capital(),
                                },
                        }}
                      >
                        {(field) => (
                          <field.TextField
                            inputMode="numeric"
                            label={label(m.legal_capital(), "shareCapital")}
                            placeholder="1000"
                            required
                          />
                        )}
                      </form.AppField>
                    ) : null
                  }
                </form.Subscribe>
                <div className="grid gap-4 sm:grid-cols-2">
                  <form.AppField name="siren">
                    {(field) => (
                      <field.TextField
                        inputMode="numeric"
                        label={label(m.legal_siren(), "siren")}
                        placeholder="123456789"
                        required
                      />
                    )}
                  </form.AppField>
                  <form.AppField name="registry">
                    {(field) => (
                      <field.TextField
                        label={label(m.legal_registry(), "registry")}
                        placeholder={m.legal_registry_placeholder()}
                        required
                      />
                    )}
                  </form.AppField>
                </div>
                <form.AppField name="publisher">
                  {(field) => (
                    <field.TextField
                      autoComplete="name"
                      description={m.legal_publisher_note()}
                      label={label(m.legal_publisher(), "publisher")}
                      required
                    />
                  )}
                </form.AppField>
              </FieldGroup>
            </FieldSet>

            <FieldSet>
              <FieldLegend>{m.legal_vat()}</FieldLegend>
              <FieldGroup>
                <form.AppField name="vat">
                  {(field) => (
                    <field.SelectField
                      description={
                        field.state.value === "EXEMPT"
                          ? m.legal_vat_no_note()
                          : m.legal_vat_yes_note({ rate: formatRate(2000) })
                      }
                      items={VAT_CHOICES.map((choice) => ({
                        ...choice,
                        label: choice.label(),
                      }))}
                      label={label(m.legal_vat_question(), "vat")}
                      required
                    />
                  )}
                </form.AppField>
                <form.Subscribe
                  selector={({ values }) => values.vat === "CHARGED"}
                >
                  {(charged) =>
                    charged ? (
                      <p className="border-warning/40 text-muted-foreground rounded-lg border px-3 py-2 text-sm text-pretty">
                        <ParaglideMessage
                          markup={{
                            link: ({ children }) => (
                              <a
                                className="underline underline-offset-4"
                                href={CASH_REGISTER_RULE}
                                rel="noopener"
                                target="_blank"
                              >
                                {children}
                              </a>
                            ),
                            strong: ({ children }) => (
                              <strong className="text-foreground font-medium">
                                {children}
                              </strong>
                            ),
                          }}
                          message={m.legal_register}
                        />
                      </p>
                    ) : null
                  }
                </form.Subscribe>
                <form.Subscribe
                  selector={({ values }) => values.vat === "CHARGED"}
                >
                  {(charged) => (
                    <form.AppField
                      name="vatNumber"
                      validators={{
                        onSubmit: ({ fieldApi }) =>
                          vatNumberProblem(fieldApi.form.state.values),
                      }}
                    >
                      {(field) => (
                        <field.TextField
                          autoCapitalize="characters"
                          label={label(
                            charged
                              ? m.legal_vat_number()
                              : m.legal_vat_number_optional(),
                            "vatNumber",
                          )}
                          placeholder={m.legal_vat_number_placeholder()}
                          required={charged}
                          spellCheck={false}
                        />
                      )}
                    </form.AppField>
                  )}
                </form.Subscribe>
              </FieldGroup>
            </FieldSet>

            <FieldSet>
              <FieldLegend>{m.legal_contact()}</FieldLegend>
              <FieldGroup>
                <form.AppField name="address.line1">
                  {({ handleBlur, handleChange, name, state }) => (
                    <AddressField
                      autoComplete="address-line1"
                      country="FR"
                      label={label(m.legal_address(), "address")}
                      meta={state.meta}
                      name={name}
                      onBlur={handleBlur}
                      onPick={({ line1, postalCode, city }) =>
                        form.setFieldValue("address", (address) => ({
                          ...address,
                          line1,
                          postalCode,
                          city,
                        }))
                      }
                      onValueChange={handleChange}
                      placeholder={m.legal_address_placeholder()}
                      required
                      value={state.value}
                    />
                  )}
                </form.AppField>
                <form.AppField name="address.line2">
                  {(field) => (
                    <field.TextField
                      autoComplete="address-line2"
                      label={m.legal_address_more()}
                    />
                  )}
                </form.AppField>
                <div className="grid gap-4 sm:grid-cols-2">
                  <form.AppField
                    name="address.postalCode"
                    validators={{
                      onSubmit: ({ fieldApi, value }) =>
                        fieldApi.form.getFieldValue("vat") === "CHARGED" &&
                        !FRENCH_VAT_AREA.test(value)
                          ? { message: m.rules_vat_overseas() }
                          : undefined,
                    }}
                  >
                    {(field) => (
                      <field.TextField
                        autoComplete="postal-code"
                        inputMode="numeric"
                        label={m.locations_postal_code()}
                        required
                      />
                    )}
                  </form.AppField>
                  <form.AppField name="address.city">
                    {(field) => (
                      <field.TextField
                        autoComplete="address-level2"
                        label={m.locations_city()}
                        required
                      />
                    )}
                  </form.AppField>
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <form.AppField name="email">
                    {(field) => (
                      <field.TextField
                        autoComplete="email"
                        label={label(m.legal_email(), "email")}
                        required
                        type="email"
                      />
                    )}
                  </form.AppField>
                  <form.AppField name="phone">
                    {(field) => (
                      <field.TextField
                        autoComplete="tel"
                        label={label(m.legal_phone(), "phone")}
                        required
                        type="tel"
                      />
                    )}
                  </form.AppField>
                </div>
              </FieldGroup>
            </FieldSet>

            <FieldSet>
              <FieldLegend>{m.legal_consumers()}</FieldLegend>
              <FieldGroup>
                <div className="grid gap-4 sm:grid-cols-2">
                  <form.AppField name="mediator.name">
                    {(field) => (
                      <field.TextField
                        description={m.legal_mediator_note()}
                        label={label(m.legal_mediator(), "mediator")}
                        required
                      />
                    )}
                  </form.AppField>
                  <form.AppField name="mediator.url">
                    {(field) => (
                      <field.TextField
                        label={m.legal_mediator_site()}
                        placeholder={m.legal_mediator_site_placeholder()}
                        required
                        type="url"
                      />
                    )}
                  </form.AppField>
                </div>
                <form.AppField name="packagingId">
                  {(field) => (
                    <field.TextField
                      description={m.legal_packaging_note()}
                      label={label(m.legal_packaging(), "packagingId")}
                      placeholder={m.legal_packaging_placeholder()}
                    />
                  )}
                </form.AppField>
              </FieldGroup>
            </FieldSet>
          </FieldGroup>
        </fieldset>
      </SettingsCard>
    </form>
  );
}
