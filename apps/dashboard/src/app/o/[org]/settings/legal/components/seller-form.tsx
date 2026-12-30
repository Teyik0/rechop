import { ParaglideMessage } from "@inlang/paraglide-js-react";
import { LEGAL_FORMS } from "@rechop/server/modules/legal/constants";
import * as LegalModel from "@rechop/server/modules/legal/model";
import { FRENCH_VAT_AREA } from "@rechop/server/modules/orders/constants";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@rechop/ui/components/card";
import { FieldDescription, FieldGroup } from "@rechop/ui/components/field";
import {
  focusFirstError,
  submitOnce,
  useAppForm,
} from "@rechop/ui/components/form";
import { standardSchema } from "@rechop/ui/lib/schema";
import { cn } from "@rechop/ui/lib/utils";
import { useRouter } from "@teyik0/furin/link";
import { t } from "elysia";
import { useCallback } from "react";
import { toast } from "sonner";

import { AddressField } from "../../../../../../components/address-field";
import { AiFilled, useChatForm } from "../../../../../../components/chat";
import { RequiredNote } from "../../../../../../components/required-note";
import { toastProblem } from "../../../../../../components/toaster";
import { UnsavedBar } from "../../../../../../components/unsaved-bar";
import { api } from "../../../../../../lib/api";
import { formatRate } from "../../../../../../lib/format";
import { m } from "../../../../../../paraglide/messages";
import {
  CAPITAL,
  CASH_REGISTER_RULE,
  formLabel,
  POSTAL_CODE,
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

const identityForm = standardSchema(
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

const problemsOf = (values: FormValues) => {
  const { postalCode } = values.address;
  const problems: [string[], { message: string } | undefined][] = [
    [
      ["shareCapital"],
      values.legalForm === "EI" || CAPITAL.test(values.shareCapital)
        ? undefined
        : { message: m.rules_share_capital() },
    ],
    [["vatNumber"], vatNumberProblem(values)],
    [
      ["address", "postalCode"],
      values.vat === "CHARGED" &&
      POSTAL_CODE.test(postalCode) &&
      !FRENCH_VAT_AREA.test(postalCode)
        ? { message: m.rules_vat_overseas() }
        : undefined,
    ],
  ];
  return problems.flatMap(([path, problem]) =>
    problem ? [{ ...problem, path }] : [],
  );
};

const sellerForm: typeof identityForm = {
  "~standard": {
    ...identityForm["~standard"],
    validate: (value) => {
      const result = identityForm["~standard"].validate(value);
      if (result instanceof Promise) {
        return result;
      }
      const issues = [
        ...(result.issues ?? []),
        ...problemsOf(value as FormValues),
      ];
      return issues.length ? { issues } : result;
    },
  },
};

export function SellerForm({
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
    <form {...submitOnce(form)} className="min-w-0" noValidate>
      <fieldset className="grid min-w-0 gap-6" disabled={!canManage}>
        <Card>
          <CardHeader>
            <CardTitle>{m.legal_business()}</CardTitle>
            <CardDescription>{m.legal_business_note()}</CardDescription>
            {canManage ? null : (
              <CardDescription>{m.legal_business_owner()}</CardDescription>
            )}
          </CardHeader>
          <CardContent>
            <FieldGroup>
              <RequiredNote />
              <form.Subscribe
                selector={({ values }) => values.legalForm !== "EI"}
              >
                {(isCompany) => (
                  <div
                    className={cn(
                      "grid items-start gap-4",
                      isCompany && "@md/field-group:grid-cols-2",
                    )}
                  >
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
                    {isCompany ? (
                      <form.AppField name="shareCapital">
                        {(field) => (
                          <field.TextField
                            inputMode="numeric"
                            label={label(m.legal_capital(), "shareCapital")}
                            placeholder="1000"
                            required
                          />
                        )}
                      </form.AppField>
                    ) : null}
                  </div>
                )}
              </form.Subscribe>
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
              <div className="grid items-start gap-4 @md/field-group:grid-cols-2">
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
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>{m.legal_vat()}</CardTitle>
          </CardHeader>
          <CardContent>
            <FieldGroup>
              <form.Subscribe
                selector={({ values }) => values.vat === "CHARGED"}
              >
                {(charged) => (
                  <>
                    <div className="grid items-start gap-4 @md/field-group:grid-cols-2">
                      <form.AppField name="vat">
                        {(field) => (
                          <field.SelectField
                            items={VAT_CHOICES.map((choice) => ({
                              ...choice,
                              label: choice.label(),
                            }))}
                            label={label(m.legal_vat_question(), "vat")}
                            required
                          />
                        )}
                      </form.AppField>
                      <form.AppField name="vatNumber">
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
                    </div>
                    <FieldDescription>
                      {charged
                        ? m.legal_vat_yes_note({ rate: formatRate(2000) })
                        : m.legal_vat_no_note()}
                    </FieldDescription>
                    {charged ? (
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
                    ) : null}
                  </>
                )}
              </form.Subscribe>
            </FieldGroup>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>{m.legal_contact()}</CardTitle>
          </CardHeader>
          <CardContent>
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
              <div className="grid items-start gap-4 @md/field-group:grid-cols-[8rem_1fr]">
                <form.AppField name="address.postalCode">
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
              <div className="grid items-start gap-4 @md/field-group:grid-cols-2">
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
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>{m.legal_consumers()}</CardTitle>
          </CardHeader>
          <CardContent>
            <FieldGroup>
              <div className="grid items-start gap-4 @md/field-group:grid-cols-2">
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
          </CardContent>
        </Card>
      </fieldset>
      <form.Subscribe selector={({ isDefaultValue }) => isDefaultValue}>
        {(unchanged) =>
          unchanged ? null : <UnsavedBar onDiscard={() => form.reset()} />
        }
      </form.Subscribe>
    </form>
  );
}
