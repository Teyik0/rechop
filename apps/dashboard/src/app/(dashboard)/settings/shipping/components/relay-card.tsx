import type * as CarrierModel from "@rechop/server/modules/carriers/model";
import type * as StoreModel from "@rechop/server/modules/stores/model";
import { Badge } from "@rechop/ui/components/badge";
import { Button } from "@rechop/ui/components/button";
import { FieldError } from "@rechop/ui/components/field";
import {
  SubmitButton,
  submitOnce,
  useAppForm,
} from "@rechop/ui/components/form";
import { useRouter } from "@teyik0/furin/link";
import { useCallback, useEffect, useEffectEvent, useState } from "react";
import { toast } from "sonner";

import { AiFilled, useChatForm } from "../../../../../components/chat";
import { ConfirmDelete } from "../../../../../components/confirm-delete";
import { SettingsCard } from "../../../../../components/settings-card";
import { toastProblem } from "../../../../../components/toaster";
import { api } from "../../../../../lib/api";
import { currencySign, formatPrice } from "../../../../../lib/format";
import type { Prices } from "../../../../../lib/prices";
import { validAmount } from "../../../../../lib/prices";
import { PriceInput } from "../../../products/components/price-inputs";
import { BoxtalDialog } from "./boxtal-dialog";
import {
  franceRate,
  relayFilled,
  relayFormTool,
  relayPrices,
} from "./relay-chat-form";

type Store = StoreModel.storeListItem;
type Account = CarrierModel.carrierAccount | null;

const ACCOUNT = {
  ACTIVE: {
    label: "Connected",
    tone: "default",
    detail:
      "Boxtal gives your customers the points near them, and bills you for the labels you create there.",
    action: "Replace Keys",
  },
  REFUSED: {
    label: "Refused by Boxtal",
    tone: "destructive",
    detail:
      "Boxtal no longer accepts these keys, so your customers do not see relay points. Connect Boxtal again with new ones.",
    action: "Reconnect Boxtal",
  },
  NONE: {
    label: "Not Connected",
    tone: "outline",
    detail:
      "Connect your own Boxtal account, for professionals: it gives your customers the points near them, and you create your labels there.",
    action: "Connect Boxtal",
  },
} as const;

function BoxtalAccount({
  account,
  canManage,
}: {
  account: Account;
  canManage: boolean;
}) {
  const { refresh } = useRouter();
  const { action, detail } = ACCOUNT[account?.status ?? "NONE"];
  const disconnect = async () => {
    const { error } = await api["carrier-account"].delete();
    if (error) {
      toastProblem(error.value);
      return;
    }
    toast.success("Boxtal disconnected.");
    await refresh();
  };
  return (
    <div className="grid gap-3 border-t px-4 py-4 text-sm">
      <p className="text-pretty">{detail}</p>
      {account?.testMode ? (
        <p className="text-muted-foreground text-xs text-pretty">
          Payments are in test mode here, so Rechop uses Boxtal’s test server:
          its keys are not those of your real account.
        </p>
      ) : null}
      {canManage ? (
        <div className="flex flex-wrap gap-2">
          <BoxtalDialog
            trigger={
              <Button
                size="sm"
                type="button"
                variant={account?.status === "ACTIVE" ? "outline" : "default"}
              >
                {action}
              </Button>
            }
          />
          {account ? (
            <ConfirmDelete
              description="Rechop deletes your Boxtal keys. Customers no longer see relay points; your prices stay, and so do the orders already placed."
              kind="Keys"
              name="your Boxtal keys"
              onConfirm={disconnect}
              size="sm"
              variant="ghost"
            />
          ) : null}
        </div>
      ) : (
        <p className="text-muted-foreground text-xs">
          Only owners connect Boxtal.
        </p>
      )}
    </div>
  );
}

const relayAmountOf = (store: Store) => franceRate(store)?.relayAmount ?? null;

const savePrices = async (
  stores: Store[],
  opened: Store[],
  prices: Prices,
  saved: Map<string, Store>,
) => {
  for (const store of stores) {
    const rate = franceRate(store);
    const relayAmount = prices[store.id] ?? null;
    const before = opened.find(({ id }) => id === store.id) ?? store;
    const edited = relayAmount !== relayAmountOf(before);
    if (edited && !rate && relayAmount !== null) {
      toast.error(
        `${store.name} no longer ships to France, so its relay price was not saved. Add France to it above, then save again.`,
      );
      return false;
    }
    if (edited && rate) {
      const { version } =
        relayAmountOf(store) === relayAmountOf(before) ? store : before;
      // biome-ignore lint/performance/noAwaitInLoops: the first refusal stops the save and names its store
      const { data, error } = await api.stores({ storeId: store.id }).patch(
        {
          shipping: {
            update: [
              {
                country: "FR",
                amount: rate.amount,
                maxDays: rate.maxDays,
                relayAmount,
              },
            ],
          },
        },
        { headers: { "x-version": version } },
      );
      if (error) {
        toastProblem(error.value);
        return false;
      }
      saved.set(store.id, data);
    }
  }
  return true;
};

const visibilityNote = (account: Account, offered: number) => {
  if (!offered) {
    return "Leave a price empty not to offer relay points. 0 ships for free.";
  }
  return account?.status === "ACTIVE"
    ? "Customers in France see the choice at checkout."
    : "Customers see the choice once Boxtal is connected.";
};

function RelayPrices({
  account,
  stores,
}: {
  account: Account;
  stores: Store[];
}) {
  const [opened, setOpened] = useState(stores);
  const form = useAppForm({
    defaultValues: { prices: relayPrices(opened) },
    onSubmit: async ({ value }) => {
      const saved = new Map<string, Store>();
      const done = await savePrices(stores, opened, value.prices, saved);
      const withSaved = (list: Store[]) =>
        list.map((store) => saved.get(store.id) ?? store);
      if (done) {
        toast.success("Relay prices saved.");
      }
      if (done && form.state.values.prices === value.prices) {
        const latest = withSaved(stores);
        setOpened(latest);
        form.reset({ prices: relayPrices(latest) });
      } else {
        setOpened(withSaved);
      }
    },
  });
  const receive = useEffectEvent(() => {
    if (!form.state.isTouched) {
      setOpened(stores);
      return;
    }
    const added = stores.filter(
      (store) => !opened.some(({ id }) => id === store.id),
    );
    if (added.length) {
      setOpened([...opened, ...added]);
      form.setFieldValue("prices", (prices) => ({
        ...relayPrices(added),
        ...prices,
      }));
    }
  });
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new list of stores is what the form receives
  useEffect(() => receive(), [stores]);
  const toForm = useCallback(
    (fields: Parameters<typeof relayFilled>[0]) =>
      relayFilled(fields, form.state.values.prices, stores),
    [form, stores],
  );
  const recap = useCallback(() => form.state.values, [form]);
  const filled = useChatForm(form, { ...relayFormTool, recap, toForm });

  return (
    <form {...submitOnce(form)} noValidate>
      <form.Field
        name="prices"
        validators={{
          onSubmit: ({ value }) =>
            Object.values(value).every(validAmount)
              ? undefined
              : "Enter a price of 0 or more, or leave it empty",
        }}
      >
        {(field) => (
          <div className="grid gap-3 border-t px-4 py-4">
            <h3 className="flex items-center text-sm font-medium">
              Price to a relay point
              <AiFilled when={filled.has("prices")} />
            </h3>
            <ul className="grid gap-2">
              {stores.map((store) => {
                const rate = franceRate(store);
                const id = `relay-${store.id}`;
                return (
                  <li className="flex items-center gap-3" key={store.id}>
                    <label className="grid min-w-0 flex-1 text-sm" htmlFor={id}>
                      <span className="truncate">{store.name}</span>
                      <span className="text-muted-foreground text-xs">
                        {rate
                          ? `${formatPrice(rate.amount, store.currency)} to an address in France`
                          : "Ships to France first: add the country above."}
                      </span>
                    </label>
                    {rate ? (
                      <>
                        <PriceInput
                          aria-invalid={!field.state.meta.isValid}
                          className="w-24"
                          id={id}
                          onChange={(cents) => {
                            const { [store.id]: _, ...rest } =
                              field.state.value;
                            field.handleChange(
                              Number.isNaN(cents)
                                ? rest
                                : { ...rest, [store.id]: cents },
                            );
                          }}
                          placeholder="None"
                          value={field.state.value[store.id] ?? Number.NaN}
                        />
                        <span className="text-muted-foreground w-6 text-sm">
                          {currencySign(store.currency)}
                        </span>
                      </>
                    ) : null}
                  </li>
                );
              })}
            </ul>
            <FieldError
              errors={field.state.meta.errors.map((message) => ({ message }))}
            />
          </div>
        )}
      </form.Field>
      <div className="bg-muted/40 text-muted-foreground flex flex-wrap items-center justify-between gap-3 border-t px-4 py-2.5 text-xs">
        <span>
          {visibilityNote(account, Object.keys(relayPrices(stores)).length)}
        </span>
        <SubmitButton size="sm">Save Prices</SubmitButton>
      </div>
    </form>
  );
}

export function RelayCard({
  account,
  canManage,
  stores,
}: {
  account: Account;
  canManage: boolean;
  stores: Store[];
}) {
  const { label, tone } = ACCOUNT[account?.status ?? "NONE"];
  return (
    <SettingsCard
      action={<Badge variant={tone}>{label}</Badge>}
      description="Customers in France can choose a Mondial Relay or Chronopost point near them, at one price for both."
      title="Relay Points"
    >
      <BoxtalAccount account={account} canManage={canManage} />
      {stores.length ? <RelayPrices account={account} stores={stores} /> : null}
    </SettingsCard>
  );
}
