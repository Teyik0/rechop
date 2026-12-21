import type * as PaymentModel from "@rechop/server/modules/payments/model";
import { COUNTRIES } from "@rechop/server/modules/stores/constants";
import { Badge } from "@rechop/ui/components/badge";
import { Button } from "@rechop/ui/components/button";
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from "@rechop/ui/components/combobox";
import {
  Field,
  FieldDescription,
  FieldLabel,
} from "@rechop/ui/components/field";
import { ExternalLinkIcon } from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { SettingsCard } from "../../../../components/settings-card";
import { api } from "../../../../lib/api";
import { countryName, formatDate } from "../../../../lib/format";
import { ACCOUNT_STATUS, FEE_PERCENT } from "../constants";

type Country = (typeof COUNTRIES)[number];

const BY_NAME = [...COUNTRIES].toSorted((a, b) =>
  countryName(a).localeCompare(countryName(b)),
);

export function PaymentAccountCard({
  account,
  canManage,
}: {
  account: PaymentModel.account | null;
  canManage: boolean;
}) {
  const [country, setCountry] = useState<Country | null>(null);
  const [pending, startTransition] = useTransition();
  const status = account ? ACCOUNT_STATUS[account.status] : null;

  const openStripe = () =>
    startTransition(async () => {
      const { data, error } = await api["payment-account"].link.post(
        account || !country ? {} : { country },
      );
      if (error) {
        toast.error(
          "detail" in error.value && typeof error.value.detail === "string"
            ? error.value.detail
            : "Stripe did not answer. Try again.",
        );
        return;
      }
      window.location.assign(data.url);
    });

  return (
    <SettingsCard
      action={
        status ? <Badge variant={status.tone}>{status.label}</Badge> : null
      }
      description={`Customers pay by card on Stripe, straight to your own Stripe account, shared by all your stores. Rechop takes ${FEE_PERCENT} of each paid order, and Stripe its own fees.`}
      footer={
        account?.dueBy && account.status !== "ACTIVE" ? (
          <span>
            Due by {formatDate(account.dueBy)}, before Stripe stops payments.
          </span>
        ) : null
      }
      title="Stripe Account"
    >
      <div className="grid gap-4 border-t px-4 py-4 text-sm">
        <p className="text-pretty">
          {status
            ? status.detail
            : "Your stores refuse checkout until your Stripe account is set up. Stripe asks for your business details, identity and bank account on its own pages."}
        </p>
        {canManage ? (
          <div className="grid justify-items-start gap-3">
            {account ? null : (
              <Field className="w-64">
                <FieldLabel htmlFor="payment-country">
                  Country of your business
                </FieldLabel>
                <Combobox
                  items={BY_NAME}
                  itemToStringLabel={countryName}
                  onValueChange={(value) =>
                    setCountry(BY_NAME.find((code) => code === value) ?? null)
                  }
                  value={country}
                >
                  <ComboboxInput
                    id="payment-country"
                    placeholder="Search countries…"
                  />
                  <ComboboxContent>
                    <ComboboxEmpty>No country found.</ComboboxEmpty>
                    <ComboboxList>
                      {(code: Country) => (
                        <ComboboxItem key={code} value={code}>
                          {countryName(code)}
                        </ComboboxItem>
                      )}
                    </ComboboxList>
                  </ComboboxContent>
                </Combobox>
                <FieldDescription>It cannot change later.</FieldDescription>
              </Field>
            )}
            {account && !status?.action ? null : (
              <Button
                disabled={pending || !(account || country)}
                onClick={openStripe}
              >
                {status?.action ?? "Set up with Stripe"}
                <ExternalLinkIcon aria-hidden="true" />
              </Button>
            )}
          </div>
        ) : (
          <p className="text-muted-foreground text-xs">
            Only owners set up and manage the Stripe account.
          </p>
        )}
      </div>
    </SettingsCard>
  );
}
