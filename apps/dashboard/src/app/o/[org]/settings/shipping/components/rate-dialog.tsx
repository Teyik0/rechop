import { MAX_DELIVERY_DAYS } from "@rechop/server/modules/stores/constants";
import * as StoreModel from "@rechop/server/modules/stores/model";
import { Button } from "@rechop/ui/components/button";
import {
  Combobox,
  ComboboxChip,
  ComboboxChips,
  ComboboxChipsInput,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxList,
  ComboboxValue,
  useComboboxAnchor,
} from "@rechop/ui/components/combobox";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@rechop/ui/components/dialog";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@rechop/ui/components/field";
import {
  SubmitButton,
  submitOnce,
  useAppForm,
} from "@rechop/ui/components/form";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from "@rechop/ui/components/input-group";
import type { ReactElement } from "react";
import { useState } from "react";
import { toast } from "sonner";
import { Value } from "typebox/value";

import { ConfirmDelete } from "../../../../../../components/confirm-delete";
import { toastProblem } from "../../../../../../components/toaster";
import { api } from "../../../../../../lib/api";
import {
  countriesByName,
  countryName,
  currencySign,
  formatAmount,
  formatList,
  formatPrice,
} from "../../../../../../lib/format";
import { validAmount } from "../../../../../../lib/prices";
import { m } from "../../../../../../paraglide/messages";

type Store = StoreModel.storeListItem;
interface Group {
  amount: number;
  countries: StoreModel.country[];
  maxDays: number;
}

const editsOf = (
  { shipping }: Store,
  group: Group | undefined,
  { amount, countries, maxDays }: Group,
): StoreModel.shippingEdits => {
  const held = new Map(shipping.map((rate) => [rate.country, rate]));
  const rates = countries.map((country) => ({ country, amount, maxDays }));
  return {
    create: rates.filter(({ country }) => !held.has(country)),
    update: rates.filter(({ country }) => {
      const rate = held.get(country);
      return rate && (rate.amount !== amount || rate.maxDays !== maxDays);
    }),
    delete: (group?.countries ?? []).filter(
      (country) => !countries.includes(country),
    ),
  };
};

const save = async (store: Store, shipping: StoreModel.shippingEdits) => {
  const { error } = await api
    .stores({ storeId: store.id })
    .patch({ shipping }, { headers: { "x-version": store.version } });
  if (error) {
    toastProblem(error.value);
    return false;
  }
  toast.success(m.settings_rates_saved());
  return true;
};

export function RateDialog({
  group,
  store,
  trigger,
}: {
  group?: Group;
  store: Store;
  trigger: ReactElement;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog onOpenChange={setOpen} open={open}>
      <DialogTrigger render={trigger} />
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-md">
        <RateForm group={group} onDone={() => setOpen(false)} store={store} />
      </DialogContent>
    </Dialog>
  );
}

function Countries({
  invalid,
  onChange,
  store,
  value,
}: {
  invalid: boolean;
  onChange: (countries: StoreModel.country[]) => void;
  store: Store;
  value: StoreModel.country[];
}) {
  const anchor = useComboboxAnchor();
  const held = new Map(
    store.shipping.map(({ amount, country }) => [country, amount]),
  );
  return (
    <Combobox
      items={countriesByName()}
      itemToStringLabel={countryName}
      multiple
      onValueChange={onChange}
      value={value}
    >
      <ComboboxChips ref={anchor}>
        <ComboboxValue>
          {value.map((country) => (
            <ComboboxChip key={country}>{countryName(country)}</ComboboxChip>
          ))}
        </ComboboxValue>
        <ComboboxChipsInput
          aria-invalid={invalid}
          autoComplete="off"
          id="countries"
          placeholder={
            value.length ? undefined : m.settings_rate_country_search()
          }
        />
      </ComboboxChips>
      <ComboboxContent anchor={anchor}>
        <ComboboxEmpty>{m.settings_country_none()}</ComboboxEmpty>
        <ComboboxList>
          {(country: StoreModel.country) => {
            const amount = held.get(country);
            return (
              <ComboboxItem key={country} value={country}>
                {countryName(country)}
                {amount === undefined ? null : (
                  <span className="text-muted-foreground ml-auto tabular-nums">
                    {formatPrice(amount, store.currency)}
                  </span>
                )}
              </ComboboxItem>
            );
          }}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}

function RateForm({
  onDone,
  ...latest
}: {
  group?: Group;
  onDone: () => void;
  store: Store;
}) {
  const [{ group, store }] = useState(latest);
  const form = useAppForm({
    defaultValues: {
      amount: group ? group.amount / 100 : Number.NaN,
      countries: group?.countries ?? [],
      maxDays: group?.maxDays ?? Number.NaN,
    },
    onSubmit: async ({ value }) => {
      const saved = await save(
        store,
        editsOf(store, group, {
          amount: Math.round(value.amount * 100),
          countries: value.countries,
          maxDays: value.maxDays,
        }),
      );
      if (saved) {
        onDone();
      }
    },
  });
  return (
    <form {...submitOnce(form)} className="grid gap-6" noValidate>
      <DialogHeader>
        <DialogTitle>
          {group ? m.settings_rate_edit() : m.settings_rates_add()}
        </DialogTitle>
        <DialogDescription>{m.settings_rate_detail()}</DialogDescription>
      </DialogHeader>
      <FieldGroup>
        <form.Field
          name="countries"
          validators={{
            onSubmit: ({ value }) =>
              value.length ? undefined : m.settings_rate_country_missing(),
          }}
        >
          {(field) => {
            const invalid = !field.state.meta.isValid;
            const moved = field.state.value.filter(
              (country) =>
                !group?.countries.includes(country) &&
                store.shipping.some((rate) => rate.country === country),
            );
            return (
              <Field data-invalid={invalid}>
                <FieldLabel htmlFor="countries" required>
                  {m.settings_rate_countries()}
                </FieldLabel>
                <Countries
                  invalid={invalid}
                  onChange={field.handleChange}
                  store={store}
                  value={field.state.value}
                />
                {moved.length ? (
                  <FieldDescription>
                    {m.settings_rate_replaces({
                      countries: formatList(moved.map(countryName)),
                    })}
                  </FieldDescription>
                ) : null}
                <FieldError
                  errors={field.state.meta.errors.map((message) => ({
                    message,
                  }))}
                />
              </Field>
            );
          }}
        </form.Field>
        <form.Field
          name="amount"
          validators={{
            onSubmit: ({ value }) =>
              validAmount(Math.round(value * 100))
                ? undefined
                : m.settings_rate_missing(),
          }}
        >
          {(field) => {
            const invalid = !field.state.meta.isValid;
            return (
              <Field data-invalid={invalid}>
                <FieldLabel htmlFor="amount" required>
                  {m.settings_rate()}
                </FieldLabel>
                <InputGroup>
                  <InputGroupInput
                    aria-invalid={invalid}
                    autoComplete="off"
                    className="tabular-nums"
                    id="amount"
                    inputMode="decimal"
                    min={0}
                    onChange={(event) =>
                      field.handleChange(event.target.valueAsNumber)
                    }
                    placeholder={formatAmount(490)}
                    required
                    step={0.01}
                    type="number"
                    value={
                      Number.isNaN(field.state.value) ? "" : field.state.value
                    }
                  />
                  <InputGroupAddon align="inline-end">
                    <InputGroupText>
                      {currencySign(store.currency)}
                    </InputGroupText>
                  </InputGroupAddon>
                </InputGroup>
                <FieldError
                  errors={field.state.meta.errors.map((message) => ({
                    message,
                  }))}
                />
              </Field>
            );
          }}
        </form.Field>
        <form.Field
          name="maxDays"
          validators={{
            onSubmit: ({ value }) =>
              Value.Check(StoreModel.maxDays, value)
                ? undefined
                : m.settings_rate_days_wrong({ max: MAX_DELIVERY_DAYS }),
          }}
        >
          {(field) => {
            const invalid = !field.state.meta.isValid;
            return (
              <Field data-invalid={invalid}>
                <FieldLabel htmlFor="maxDays" required>
                  {m.settings_rate_within()}
                </FieldLabel>
                <InputGroup>
                  <InputGroupInput
                    aria-invalid={invalid}
                    autoComplete="off"
                    className="tabular-nums"
                    id="maxDays"
                    inputMode="numeric"
                    max={MAX_DELIVERY_DAYS}
                    min={1}
                    onChange={(event) =>
                      field.handleChange(event.target.valueAsNumber)
                    }
                    placeholder="5"
                    required
                    step={1}
                    type="number"
                    value={
                      Number.isNaN(field.state.value) ? "" : field.state.value
                    }
                  />
                  <InputGroupAddon align="inline-end">
                    <InputGroupText>{m.settings_days_unit()}</InputGroupText>
                  </InputGroupAddon>
                </InputGroup>
                <FieldDescription>
                  {m.settings_rate_days_note()}
                </FieldDescription>
                <FieldError
                  errors={field.state.meta.errors.map((message) => ({
                    message,
                  }))}
                />
              </Field>
            );
          }}
        </form.Field>
      </FieldGroup>
      <DialogFooter>
        {group ? (
          <ConfirmDelete
            action={m.settings_rate_delete()}
            className="sm:mr-auto"
            description={m.settings_rate_delete_detail({
              countries: formatList(group.countries.map(countryName)),
              store: store.name,
            })}
            name={m.settings_rate_this()}
            onConfirm={async () => {
              if (await save(store, { delete: group.countries })) {
                onDone();
              }
            }}
          />
        ) : null}
        <DialogClose render={<Button type="button" variant="outline" />}>
          {m.common_cancel()}
        </DialogClose>
        <SubmitButton>
          {group ? m.settings_rate_save() : m.settings_rates_add()}
        </SubmitButton>
      </DialogFooter>
    </form>
  );
}
