import type * as LocationModel from "@rechop/server/modules/locations/model";
import type * as StoreModel from "@rechop/server/modules/stores/model";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@rechop/ui/components/card";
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
  FieldGroup,
  FieldLabel,
} from "@rechop/ui/components/field";
import {
  focusFirstError,
  submitOnce,
  useAppForm,
  useSelector,
  validateOnSubmitThenChange,
} from "@rechop/ui/components/form";
import { Switch } from "@rechop/ui/components/switch";
import { useMinute } from "@rechop/ui/hooks/use-minute";
import { useQuery } from "@teyik0/furin/client";
import { useRouter } from "@teyik0/furin/link";
import type { ReactNode } from "react";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Value } from "typebox/value";

import { AddressField } from "../../../../../../components/address-field";
import { AiFilled, useChatForm } from "../../../../../../components/chat";
import { ConfirmDelete } from "../../../../../../components/confirm-delete";
import { useNavigate } from "../../../../../../components/link";
import { Page } from "../../../../../../components/page";
import { RequiredNote } from "../../../../../../components/required-note";
import { UnsavedBar } from "../../../../../../components/unsaved-bar";
import { api } from "../../../../../../lib/api";
import { countriesByName, countryName } from "../../../../../../lib/format";
import { m } from "../../../../../../paraglide/messages";
import {
  filledFrom,
  locationFormTool,
  locationRecap,
} from "./location-chat-form";
import type { LocationForm } from "./location-chat-form";
import type { LocationDraft, ReadyUnit, StoreName } from "./location-draft";
import {
  addressOf,
  draftOf,
  editsOf,
  pickupOf,
  problemsOf,
  rebased,
  weekWhen,
} from "./location-draft";
import { toastRefusal } from "./location-refusals";
import { missedCount, MissedPickups } from "./missed-pickups";
import { CustomerView } from "./opening-status";
import { SoldByField } from "./sold-by-field";
import { SpecialDatesField } from "./special-dates-field";
import { WeekField } from "./week-field";

const TIME_ZONES = Intl.supportedValuesOf("timeZone");

function Picker<Value extends string>({
  empty,
  id,
  items,
  label,
  nameOf,
  onChange,
  required,
  value,
}: {
  empty: string;
  id: string;
  items: readonly Value[];
  label: ReactNode;
  nameOf: (item: Value) => string;
  onChange: (value: Value) => void;
  required: boolean;
  value: Value;
}) {
  return (
    <Field>
      <FieldLabel htmlFor={id} required={required}>
        {label}
      </FieldLabel>
      <Combobox
        items={items}
        itemToStringLabel={nameOf}
        onValueChange={(picked: Value | null) => {
          if (picked) {
            onChange(picked);
          }
        }}
        value={value}
      >
        <ComboboxInput autoComplete="off" id={id} required={required} />
        <ComboboxContent>
          <ComboboxEmpty>{empty}</ComboboxEmpty>
          <ComboboxList>
            {(item: Value) => (
              <ComboboxItem key={item} value={item}>
                {nameOf(item)}
              </ComboboxItem>
            )}
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
    </Field>
  );
}

function hoursNote(shown: boolean, { hours }: LocationModel.locationResult) {
  if (shown) {
    return m.locations_hours_shown();
  }
  return hours ? (
    <span className="text-destructive">{m.locations_hours_lost()}</span>
  ) : (
    m.locations_hours_off()
  );
}

const READY_UNITS = [
  { label: m.locations_minutes, value: "MINUTES" },
  { label: m.locations_hours_unit, value: "HOURS" },
];

function pickupNote(
  { collects, shown, stores }: LocationDraft,
  { pickup }: LocationModel.locationResult,
) {
  if (!shown) {
    return pickup ? (
      <span className="text-destructive">{m.locations_pickup_lost()}</span>
    ) : (
      m.locations_pickup_needs()
    );
  }
  if (collects) {
    return stores.length
      ? m.locations_pickup_on()
      : m.locations_pickup_no_store();
  }
  return pickup ? m.locations_pickup_stopping() : m.locations_pickup_offer();
}

const NO_STORES: StoreModel.storeListItem[] = [];

const zoneName = (timeZone: string) => timeZone.replaceAll("_", " ");

const messageOf = (meta: { errors: unknown[] } | undefined) => {
  const [error] = meta?.errors ?? [];
  return typeof error === "object" && error && "message" in error
    ? String(error.message)
    : undefined;
};

export function LocationEditor({
  initial,
}: {
  initial: LocationModel.locationResult;
}) {
  const navigate = useNavigate();
  const { refresh } = useRouter();
  const { data: locations = [initial] } = useQuery(api.locations.get.live());
  const { data: stores = NO_STORES } = useQuery(api.stores.get.live());
  const now = useMinute();
  const [saved, setSaved] = useState(initial);
  const [discards, setDiscards] = useState(0);
  const place = api.locations({ locationId: saved.id });
  const onlyHere: StoreName[] = stores.filter(
    (store) =>
      saved.stores.includes(store.id) &&
      store.locations.every((id) => id === saved.id),
  );

  const form = useAppForm({
    defaultValues: draftOf(saved),
    validationLogic: validateOnSubmitThenChange,
    validators: {
      onDynamic: ({ value }: { value: LocationDraft }) =>
        problemsOf(value, onlyHere),
    },
    onSubmitInvalid: focusFirstError,
    onSubmit: async ({ value, formApi }) => {
      const { data, error } = await place.patch(editsOf(saved, value), {
        headers: { "x-version": saved.version },
      });
      if (error) {
        toastRefusal(error.value);
        return;
      }
      const draft = draftOf(data);
      const current = rebased(draft, value, formApi.state.values);
      setSaved(data);
      formApi.reset(draft);
      formApi.reset(current, { keepDefaultValues: true });
      if (data.missedPickups.length) {
        toast.warning(m.locations_saved(), {
          description: m.locations_missed_saved(missedCount(data)),
        });
      } else {
        toast.success(m.locations_saved());
      }
      await refresh();
    },
  });

  const latest = locations.find(({ id }) => id === saved.id);
  const { missedPickups } =
    latest && latest.version >= saved.version ? latest : saved;
  const untouched = useSelector(
    form.store,
    ({ isDefaultValue }) => isDefaultValue,
  );
  const addressed = useSelector(form.store, ({ values }) =>
    Boolean(addressOf(values) ?? pickupOf(values)),
  );
  const country = useSelector(
    form.store,
    ({ values }) => values.address.country,
  );
  useEffect(() => {
    if (
      untouched &&
      latest &&
      (latest.version > saved.version ||
        (latest.version === saved.version &&
          !Value.Equal(latest.stores, saved.stores)))
    ) {
      setSaved(latest);
      form.reset(draftOf(latest));
    }
  }, [form, latest, saved, untouched]);

  const toForm = useCallback(
    (fields: Partial<LocationForm>) => ({
      ...filledFrom(fields, form.state.values, stores),
    }),
    [form, stores],
  );
  const recap = useCallback(
    () => locationRecap(form.state.values, stores),
    [form, stores],
  );
  const aiFilled = useChatForm(form, { ...locationFormTool, toForm, recap });
  const titled = (text: string, field: keyof LocationDraft) => (
    <span className="flex items-center">
      {text}
      <AiFilled when={aiFilled.has(field)} />
    </span>
  );

  return (
    <Page
      parents={[
        { label: m.common_nav_settings(), to: "/settings" },
        { label: m.common_nav_locations(), to: "/settings/locations" },
      ]}
      title={saved.name}
    >
      <form
        {...submitOnce(form)}
        className="mx-auto grid w-full max-w-5xl items-start gap-6 pb-20 @3xl/main:grid-cols-[minmax(0,1fr)_18rem]"
        noValidate
      >
        <div className="grid gap-6">
          <MissedPickups missedPickups={missedPickups} />
          <Card>
            <CardHeader>
              <CardTitle>{m.locations_location()}</CardTitle>
              <CardDescription>{m.locations_details_note()}</CardDescription>
            </CardHeader>
            <CardContent>
              <FieldGroup>
                <RequiredNote />
                <form.AppField name="name">
                  {(field) => (
                    <field.TextField
                      autoComplete="off"
                      label={titled(m.common_name(), "name")}
                      required
                    />
                  )}
                </form.AppField>
                <form.Field name="address.country">
                  {(field) => (
                    <Picker<StoreModel.country>
                      empty={m.locations_country_none()}
                      id="address.country"
                      items={countriesByName()}
                      label={m.locations_country()}
                      nameOf={countryName}
                      onChange={field.handleChange}
                      required={addressed}
                      value={field.state.value}
                    />
                  )}
                </form.Field>
                <form.AppField name="address.line1">
                  {({ handleBlur, handleChange, name, state }) => (
                    <AddressField
                      autoComplete="off"
                      country={country}
                      key={`${country} ${discards}`}
                      label={titled(m.locations_address(), "address")}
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
                      placeholder={m.locations_address_placeholder()}
                      required={addressed}
                      value={state.value}
                    />
                  )}
                </form.AppField>
                <form.AppField name="address.line2">
                  {(field) => (
                    <field.TextField
                      autoComplete="off"
                      label={m.locations_address_more()}
                    />
                  )}
                </form.AppField>
                <div className="grid gap-4 sm:grid-cols-[8rem_1fr]">
                  <form.AppField name="address.postalCode">
                    {(field) => (
                      <field.TextField
                        autoComplete="off"
                        label={m.locations_postal_code()}
                        required={addressed}
                      />
                    )}
                  </form.AppField>
                  <form.AppField name="address.city">
                    {(field) => (
                      <field.TextField
                        autoComplete="off"
                        label={m.locations_city()}
                        required={addressed}
                      />
                    )}
                  </form.AppField>
                </div>
              </FieldGroup>
            </CardContent>
          </Card>

          <form.Subscribe
            selector={({ fieldMeta, values }) => ({ fieldMeta, values })}
          >
            {({ fieldMeta, values }) => {
              const problemOf = (field: string) =>
                messageOf(
                  (fieldMeta as Record<string, { errors: unknown[] }>)[field],
                );
              return (
                <>
                  <Card>
                    <CardHeader>
                      <CardTitle>
                        {titled(m.locations_sold_by(), "stores")}
                      </CardTitle>
                      <CardDescription>
                        {values.stores.length
                          ? m.locations_sold_by_note()
                          : m.locations_sold_by_none()}
                      </CardDescription>
                    </CardHeader>
                    <CardContent>
                      <SoldByField
                        location={saved}
                        locations={locations}
                        onChange={(picked) =>
                          form.setFieldValue("stores", picked)
                        }
                        problem={problemOf("stores")}
                        stores={stores}
                        value={values.stores}
                      />
                    </CardContent>
                  </Card>
                  <Card>
                    <CardHeader>
                      <CardTitle>
                        {titled(m.locations_hours(), "week")}
                      </CardTitle>
                      <CardDescription>
                        {hoursNote(values.shown, saved)}
                      </CardDescription>
                      <CardAction>
                        <form.Field name="shown">
                          {(field) => (
                            <Switch
                              aria-label={m.locations_hours_switch()}
                              checked={field.state.value}
                              onCheckedChange={(shown) => {
                                field.handleChange(shown);
                                form.setFieldValue("week", (week) =>
                                  weekWhen(shown, week),
                                );
                              }}
                            />
                          )}
                        </form.Field>
                      </CardAction>
                    </CardHeader>
                    {values.shown ? (
                      <CardContent className="grid gap-4">
                        <WeekField
                          onChange={(week) => form.setFieldValue("week", week)}
                          problemOf={(day) => problemOf(`week.${day}`)}
                          value={values.week}
                        />
                        <Picker
                          empty={m.locations_zone_none()}
                          id="timeZone"
                          items={TIME_ZONES}
                          label={titled(m.locations_zone(), "timeZone")}
                          nameOf={zoneName}
                          onChange={(timeZone) =>
                            form.setFieldValue("timeZone", timeZone)
                          }
                          required
                          value={values.timeZone}
                        />
                      </CardContent>
                    ) : null}
                  </Card>
                  {values.shown ? (
                    <Card>
                      <CardHeader>
                        <CardTitle>
                          {titled(m.locations_special_dates(), "exceptions")}
                        </CardTitle>
                        <CardDescription>
                          {m.locations_special_dates_note()}
                        </CardDescription>
                      </CardHeader>
                      <CardContent>
                        <SpecialDatesField
                          onChange={(exceptions) =>
                            form.setFieldValue("exceptions", exceptions)
                          }
                          problemOf={(index) =>
                            problemOf(`exceptions[${index}]`)
                          }
                          timeZone={values.timeZone}
                          value={values.exceptions}
                        />
                      </CardContent>
                    </Card>
                  ) : null}
                  <Card>
                    <CardHeader>
                      <CardTitle>
                        {titled(m.locations_order_pickup(), "collects")}
                      </CardTitle>
                      <CardDescription>
                        {pickupNote(values, saved)}
                      </CardDescription>
                      <CardAction>
                        <form.Field name="collects">
                          {(field) => (
                            <Switch
                              aria-label={m.locations_pickup_switch()}
                              checked={field.state.value && values.shown}
                              disabled={!values.shown}
                              onCheckedChange={field.handleChange}
                            />
                          )}
                        </form.Field>
                      </CardAction>
                    </CardHeader>
                    {values.shown && values.collects ? (
                      <CardContent>
                        <FieldGroup>
                          <div className="grid gap-2">
                            <div className="grid max-w-72 grid-cols-2 items-start gap-3">
                              <form.AppField name="readyTime">
                                {(field) => (
                                  <field.TextField
                                    autoComplete="off"
                                    className="tabular-nums"
                                    inputMode="numeric"
                                    label={titled(
                                      m.locations_ready_within(),
                                      "readyTime",
                                    )}
                                    required
                                  />
                                )}
                              </form.AppField>
                              <form.AppField name="readyUnit">
                                {(field) => (
                                  <field.SelectField
                                    items={READY_UNITS.map((unit) => ({
                                      ...unit,
                                      label: unit.label(),
                                    }))}
                                    label={m.locations_unit()}
                                    onChange={(unit) =>
                                      field.handleChange(unit as ReadyUnit)
                                    }
                                    required
                                  />
                                )}
                              </form.AppField>
                            </div>
                            <FieldDescription>
                              {m.locations_ready_note()}
                            </FieldDescription>
                          </div>
                          <form.AppField name="instructions">
                            {(field) => (
                              <field.TextareaField
                                description={m.locations_instructions_note()}
                                label={titled(
                                  m.locations_instructions(),
                                  "instructions",
                                )}
                                placeholder={m.locations_instructions_placeholder()}
                              />
                            )}
                          </form.AppField>
                        </FieldGroup>
                      </CardContent>
                    ) : null}
                  </Card>
                </>
              );
            }}
          </form.Subscribe>
          <Card>
            <CardHeader>
              <CardTitle>{m.locations_new_orders()}</CardTitle>
              <CardDescription>{m.locations_new_orders_note()}</CardDescription>
            </CardHeader>
            <CardContent>
              <form.AppField name="alertEmail">
                {(field) => (
                  <field.TextField
                    autoComplete="off"
                    description={m.locations_alert_note()}
                    label={titled(m.locations_alert(), "alertEmail")}
                    placeholder={m.locations_alert_placeholder()}
                    type="email"
                  />
                )}
              </form.AppField>
            </CardContent>
          </Card>
        </div>

        <aside className="grid gap-6 @3xl/main:sticky @3xl/main:top-16">
          <form.Subscribe selector={({ values }) => values}>
            {(values) =>
              values.shown ? (
                <Card>
                  <CardHeader>
                    <CardTitle>{m.locations_customers_see()}</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <CustomerView draft={values} now={now} />
                  </CardContent>
                </Card>
              ) : null
            }
          </form.Subscribe>
          <Card>
            <CardHeader>
              <CardTitle>{m.locations_delete()}</CardTitle>
              <CardDescription>{m.locations_delete_note()}</CardDescription>
            </CardHeader>
            <CardContent>
              <ConfirmDelete
                action={m.locations_delete()}
                description={m.locations_delete_note()}
                name={saved.name}
                onConfirm={async () => {
                  const { error } = await place.delete();
                  if (error) {
                    toastRefusal(error.value);
                    return;
                  }
                  toast.success(m.locations_deleted());
                  await navigate({ to: "/settings/locations", replace: true });
                }}
                size="sm"
              />
            </CardContent>
          </Card>
        </aside>

        <form.Subscribe selector={({ isDefaultValue }) => isDefaultValue}>
          {(unchanged) =>
            unchanged ? null : (
              <UnsavedBar
                onDiscard={() => {
                  form.reset();
                  setDiscards((count) => count + 1);
                }}
              />
            )
          }
        </form.Subscribe>
      </form>
    </Page>
  );
}
