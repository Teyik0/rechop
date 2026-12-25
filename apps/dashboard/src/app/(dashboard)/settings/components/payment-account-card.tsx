import type * as PaymentModel from "@rechop/server/modules/payments/model";
import { COUNTRIES } from "@rechop/server/modules/stores/constants";
import type * as StoreModel from "@rechop/server/modules/stores/model";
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
import {
  SubmitButton,
  submitOnce,
  useAppForm,
  useSelector,
} from "@rechop/ui/components/form";
import { ExternalLinkIcon } from "lucide-react";
import { useCallback, useTransition } from "react";

import { AiFilled, useChatForm } from "../../../../components/chat";
import { SettingsCard } from "../../../../components/settings-card";
import { toastProblem } from "../../../../components/toaster";
import { api } from "../../../../lib/api";
import { countryName, formatDate } from "../../../../lib/format";
import { ACCOUNT_STATUS, FEE_PERCENT } from "../constants";
import { paymentFormTool } from "./payment-chat-form";

const BY_NAME = [...COUNTRIES].toSorted((a, b) =>
  countryName(a).localeCompare(countryName(b)),
);

async function openStripe(body: PaymentModel.linkBody) {
  const { data, error } = await api["payment-account"].link.post(body);
  if (error) {
    toastProblem(error.value);
    return;
  }
  window.location.assign(data.url);
}

function OpenAccount({ replaces }: { replaces: boolean }) {
  const form = useAppForm({
    defaultValues: { country: null as StoreModel.country | null },
    onSubmit: async ({ value: { country } }) => {
      if (country) {
        await openStripe({ country });
      }
    },
  });
  const chosen = useSelector(form.store, ({ values }) => values.country);
  const recap = useCallback(() => form.state.values, [form]);
  const aiFilled = useChatForm(form, { ...paymentFormTool, recap });

  return (
    <form {...submitOnce(form)} className="grid justify-items-start gap-3">
      <form.Field name="country">
        {(field) => (
          <Field className="w-64">
            <FieldLabel htmlFor={field.name}>
              Country of your business
              <AiFilled when={aiFilled.has("country")} />
            </FieldLabel>
            <Combobox<StoreModel.country>
              items={BY_NAME}
              itemToStringLabel={countryName}
              onValueChange={(picked) => field.handleChange(picked)}
              value={field.state.value}
            >
              <ComboboxInput id={field.name} placeholder="Search countries…" />
              <ComboboxContent>
                <ComboboxEmpty>No country found.</ComboboxEmpty>
                <ComboboxList>
                  {(code: StoreModel.country) => (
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
      </form.Field>
      <SubmitButton disabled={!chosen}>
        {replaces ? "Open Another Account" : "Set up with Stripe"}
        <ExternalLinkIcon aria-hidden="true" />
      </SubmitButton>
    </form>
  );
}

function StripeAction({ account }: { account: PaymentModel.account | null }) {
  const [pending, startTransition] = useTransition();
  const action = account && ACCOUNT_STATUS[account.status].action;
  return action ? (
    <Button
      className="justify-self-start"
      disabled={pending}
      onClick={() => startTransition(() => openStripe({}))}
    >
      {action}
      <ExternalLinkIcon aria-hidden="true" />
    </Button>
  ) : (
    <OpenAccount replaces={account !== null} />
  );
}

export function PaymentAccountCard({
  account,
  canManage,
}: {
  account: PaymentModel.account | null;
  canManage: boolean;
}) {
  const status = account ? ACCOUNT_STATUS[account.status] : null;

  return (
    <SettingsCard
      action={
        status ? <Badge variant={status.tone}>{status.label}</Badge> : null
      }
      description={`Customers pay by card on Stripe, straight to your own Stripe account, shared by all your stores. Rechop takes ${FEE_PERCENT} of each paid order, and Stripe its own fees.`}
      footer={
        account?.dueBy ? (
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
          <StripeAction account={account} />
        ) : (
          <p className="text-muted-foreground text-xs">
            Only owners set up and manage the Stripe account.
          </p>
        )}
      </div>
    </SettingsCard>
  );
}
