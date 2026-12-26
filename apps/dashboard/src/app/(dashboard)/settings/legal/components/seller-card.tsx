import { LEGAL_FORMS } from "@rechop/server/modules/legal/constants";
import * as LegalModel from "@rechop/server/modules/legal/model";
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
import { SettingsCard } from "../../../../../components/settings-card";
import { toastProblem } from "../../../../../components/toaster";
import { api } from "../../../../../lib/api";
import {
  CAPITAL,
  CASH_REGISTER_RULE,
  FORM_LABELS,
  VAT_CHOICES,
  VAT_NUMBER,
} from "../constants";
import type { LegalForm } from "./legal-chat-form";
import { legalFormTool } from "./legal-chat-form";

const { properties } = LegalModel.identity;

const sellerForm = standardSchema(
  t.Object({
    legalName: properties.legalName,
    legalForm: properties.legalForm,
    shareCapital: t.String(),
    siren: LegalModel.siren,
    registry: properties.registry,
    vat: t.String(),
    vatNumber: t.String(),
    address: t.Object({
      ...LegalModel.address.properties,
      line2: t.String({ maxLength: 200, error: "Use up to 200 characters." }),
    }),
    email: properties.email,
    phone: properties.phone,
    publisher: properties.publisher,
    mediator: LegalModel.mediator,
    packagingId: t.String({ maxLength: 50, error: "Use up to 50 characters." }),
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

const forms = LEGAL_FORMS.map((value) => ({
  label: FORM_LABELS[value],
  value,
}));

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
      toast.success("Legal identity saved.");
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
        description="Who sells in your stores. The law asks every store to show it, so it is public: your stores refuse checkout until it is filled in. One identity for all your stores; for now, only a business established in France can sell."
        footer={
          canManage ? (
            <>
              <span>Shown on the legal notice of every store.</span>
              <SubmitButton size="sm">Save</SubmitButton>
            </>
          ) : (
            <span>Only owners change the legal identity.</span>
          )
        }
        title="Your Business"
      >
        <fieldset className="border-t px-4 py-5" disabled={!canManage}>
          <FieldGroup>
            <FieldSet>
              <FieldLegend>Identity</FieldLegend>
              <FieldGroup>
                <form.AppField name="legalForm">
                  {(field) => (
                    <field.SelectField
                      items={forms}
                      label={label("Legal form", "legalForm")}
                    />
                  )}
                </form.AppField>
                <form.AppField name="legalName">
                  {(field) => (
                    <field.TextField
                      autoComplete="organization"
                      description="The registered name, or your first and last name as a sole trader."
                      label={label("Name of the business", "legalName")}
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
                                  message:
                                    "Enter the share capital in whole euros.",
                                },
                        }}
                      >
                        {(field) => (
                          <field.TextField
                            inputMode="numeric"
                            label={label(
                              "Share capital, in euros",
                              "shareCapital",
                            )}
                            placeholder="1000"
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
                        label={label("SIREN", "siren")}
                        placeholder="123456789"
                      />
                    )}
                  </form.AppField>
                  <form.AppField name="registry">
                    {(field) => (
                      <field.TextField
                        label={label("Registered at", "registry")}
                        placeholder="RCS Lyon, or RNE"
                      />
                    )}
                  </form.AppField>
                </div>
                <form.AppField name="publisher">
                  {(field) => (
                    <field.TextField
                      autoComplete="name"
                      description="The person who answers for what your stores publish: you, or the legal representative."
                      label={label("Publication director", "publisher")}
                    />
                  )}
                </form.AppField>
              </FieldGroup>
            </FieldSet>

            <FieldSet>
              <FieldLegend>VAT</FieldLegend>
              <FieldGroup>
                <form.AppField name="vat">
                  {(field) => (
                    <field.SelectField
                      description={
                        field.state.value === "EXEMPT"
                          ? "A small business charges no VAT until its sales pass a yearly limit, unless it asked to. Your invoices then say “TVA non applicable”. Not sure? Ask your accountant or your tax office."
                          : "Your prices stay the ones customers pay: Rechop takes the French VAT out of them at checkout, at the rate of each product, and you declare it. A new product starts at the rate of its category, 20 % until you change it. A store with a location outside mainland France cannot ship. Orders already placed do not change."
                      }
                      items={VAT_CHOICES}
                      label={label("Do you charge VAT?", "vat")}
                    />
                  )}
                </form.AppField>
                <form.Subscribe
                  selector={({ values }) => values.vat === "CHARGED"}
                >
                  {(charged) =>
                    charged ? (
                      <p className="border-warning/40 text-muted-foreground rounded-lg border px-3 py-2 text-sm text-pretty">
                        <strong className="text-foreground font-medium">
                          Before your first sale, ask your accountant about the
                          cash register rule.
                        </strong>{" "}
                        A business that charges VAT and records payments from
                        consumers must hold a certificate or a statement for its
                        software (article 286, I, 3° bis of the French tax
                        code), or risk a €7,500 fine. Rechop does not provide
                        one yet.{" "}
                        <a
                          className="underline underline-offset-4"
                          href={CASH_REGISTER_RULE}
                          rel="noopener"
                          target="_blank"
                        >
                          Read the rule
                        </a>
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
                        onSubmit: ({ value }) =>
                          (charged || value) && !VAT_NUMBER.test(value)
                            ? {
                                message:
                                  "Enter a French VAT number, such as FR40303265045.",
                              }
                            : undefined,
                      }}
                    >
                      {(field) => (
                        <field.TextField
                          autoCapitalize="characters"
                          label={label(
                            charged
                              ? "VAT number"
                              : "VAT number, if you have one",
                            "vatNumber",
                          )}
                          placeholder="FR40303265045"
                          spellCheck={false}
                        />
                      )}
                    </form.AppField>
                  )}
                </form.Subscribe>
              </FieldGroup>
            </FieldSet>

            <FieldSet>
              <FieldLegend>Address and Contact</FieldLegend>
              <FieldGroup>
                <form.AppField name="address.line1">
                  {({ handleBlur, handleChange, name, state }) => (
                    <AddressField
                      autoComplete="address-line1"
                      country="FR"
                      label={label("Registered address", "address")}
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
                      placeholder="12 rue des Épices"
                      value={state.value}
                    />
                  )}
                </form.AppField>
                <form.AppField name="address.line2">
                  {(field) => (
                    <field.TextField
                      autoComplete="address-line2"
                      label="Building, floor (optional)"
                    />
                  )}
                </form.AppField>
                <div className="grid gap-4 sm:grid-cols-2">
                  <form.AppField name="address.postalCode">
                    {(field) => (
                      <field.TextField
                        autoComplete="postal-code"
                        inputMode="numeric"
                        label="Postal code"
                      />
                    )}
                  </form.AppField>
                  <form.AppField name="address.city">
                    {(field) => (
                      <field.TextField
                        autoComplete="address-level2"
                        label="City"
                      />
                    )}
                  </form.AppField>
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <form.AppField name="email">
                    {(field) => (
                      <field.TextField
                        autoComplete="email"
                        label={label("Email for customers", "email")}
                        type="email"
                      />
                    )}
                  </form.AppField>
                  <form.AppField name="phone">
                    {(field) => (
                      <field.TextField
                        autoComplete="tel"
                        label={label("Phone for customers", "phone")}
                        type="tel"
                      />
                    )}
                  </form.AppField>
                </div>
              </FieldGroup>
            </FieldSet>

            <FieldSet>
              <FieldLegend>Consumer Protection</FieldLegend>
              <FieldGroup>
                <div className="grid gap-4 sm:grid-cols-2">
                  <form.AppField name="mediator.name">
                    {(field) => (
                      <field.TextField
                        description="Selling to consumers in France requires joining one."
                        label={label("Consumer mediator", "mediator")}
                      />
                    )}
                  </form.AppField>
                  <form.AppField name="mediator.url">
                    {(field) => (
                      <field.TextField
                        label="Website of the mediator"
                        placeholder="https://"
                        type="url"
                      />
                    )}
                  </form.AppField>
                </div>
                <form.AppField name="packagingId">
                  {(field) => (
                    <field.TextField
                      description="The unique identifier your packaging eco-organisation gave you."
                      label={label(
                        "Packaging identifier (optional)",
                        "packagingId",
                      )}
                      placeholder="FR123456_01ABCD"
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
