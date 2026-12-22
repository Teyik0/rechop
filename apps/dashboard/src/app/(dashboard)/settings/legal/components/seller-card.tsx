import { LEGAL_FORMS } from "@rechop/server/modules/seller/constants";
import * as SellerModel from "@rechop/server/modules/seller/model";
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
import { toast } from "sonner";

import { SettingsCard } from "../../../../../components/settings-card";
import { toastProblem } from "../../../../../components/toaster";
import { api } from "../../../../../lib/api";
import { CAPITAL, FORM_LABELS, VAT_CHOICES, VAT_NUMBER } from "../constants";

const { properties } = SellerModel.publicSeller;

const sellerForm = standardSchema(
  t.Object({
    legalName: properties.legalName,
    legalForm: properties.legalForm,
    shareCapital: t.String(),
    siren: SellerModel.siren,
    registry: properties.registry,
    vat: t.String(),
    vatNumber: t.String(),
    address: t.Object({
      ...SellerModel.address.properties,
      line2: t.String({ maxLength: 200, error: "Use up to 200 characters." }),
    }),
    email: properties.email,
    phone: properties.phone,
    publisher: properties.publisher,
    mediator: SellerModel.mediator,
    packagingId: t.String({ maxLength: 50, error: "Use up to 50 characters." }),
  }),
);

type FormValues = Omit<
  SellerModel.putBody,
  "address" | "packagingId" | "shareCapital" | "vatExempt" | "vatNumber"
> & {
  address: Required<SellerModel.address>;
  packagingId: string;
  shareCapital: string;
  vat: string;
  vatNumber: string;
};

const valuesOf = (seller: SellerModel.seller | null): FormValues => ({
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
}: FormValues): SellerModel.putBody => ({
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
  seller: SellerModel.seller | null;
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

  return (
    <form action={submitOnce(form)} noValidate>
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
                    <field.SelectField items={forms} label="Legal form" />
                  )}
                </form.AppField>
                <form.AppField name="legalName">
                  {(field) => (
                    <field.TextField
                      autoComplete="organization"
                      description="The registered name, or your first and last name as a sole trader."
                      label="Name of the business"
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
                            label="Share capital, in euros"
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
                        label="SIREN"
                        placeholder="123456789"
                      />
                    )}
                  </form.AppField>
                  <form.AppField name="registry">
                    {(field) => (
                      <field.TextField
                        label="Registered at"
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
                      label="Publication director"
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
                          : "Rechop does not compute VAT yet: your stores refuse checkout until it does."
                      }
                      items={VAT_CHOICES}
                      label="Do you charge VAT?"
                    />
                  )}
                </form.AppField>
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
                          label={
                            charged
                              ? "VAT number"
                              : "VAT number, if you have one"
                          }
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
                  {(field) => (
                    <field.TextField
                      autoComplete="address-line1"
                      label="Registered address"
                      placeholder="12 rue des Épices"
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
                        label="Email for customers"
                        type="email"
                      />
                    )}
                  </form.AppField>
                  <form.AppField name="phone">
                    {(field) => (
                      <field.TextField
                        autoComplete="tel"
                        label="Phone for customers"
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
                        label="Consumer mediator"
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
                      label="Packaging identifier (optional)"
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
