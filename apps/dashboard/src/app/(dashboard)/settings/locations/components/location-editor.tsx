import type * as LocationModel from "@rechop/server/modules/locations/model";
import { COUNTRIES } from "@rechop/server/modules/stores/constants";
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

import { AddressField } from "../../../../../components/address-field";
import { AiFilled, useChatForm } from "../../../../../components/chat";
import { ConfirmDelete } from "../../../../../components/confirm-delete";
import { Page } from "../../../../../components/page";
import { UnsavedBar } from "../../../../../components/unsaved-bar";
import { api } from "../../../../../lib/api";
import { countryName } from "../../../../../lib/format";
import {
  filledFrom,
  locationFormTool,
  locationRecap,
} from "./location-chat-form";
import type { LocationForm } from "./location-chat-form";
import type { LocationDraft, ReadyUnit, StoreName } from "./location-draft";
import {
  draftOf,
  editsOf,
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

const BY_NAME = [...COUNTRIES].toSorted((a, b) =>
  countryName(a).localeCompare(countryName(b)),
);
const TIME_ZONES = Intl.supportedValuesOf("timeZone");

const DELETE_NOTE =
  "It is refused while the location holds stock, once an order reserved or shipped stock there, or if it is the only location a store sells from. This cannot be undone.";

function Picker<Value extends string>({
  empty,
  id,
  items,
  label,
  nameOf,
  onChange,
  value,
}: {
  empty: string;
  id: string;
  items: readonly Value[];
  label: ReactNode;
  nameOf: (item: Value) => string;
  onChange: (value: Value) => void;
  value: Value;
}) {
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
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
        <ComboboxInput autoComplete="off" id={id} />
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
    return "Every store that sells from this location shows it on its site.";
  }
  return hours ? (
    <span className="text-destructive">
      Saving takes this location off your stores’ sites and deletes its hours
      and its special dates.
    </span>
  ) : (
    "Off: no store shows this location to its customers."
  );
}

const READY_UNITS = [
  { label: "Minutes", value: "MINUTES" },
  { label: "Hours", value: "HOURS" },
];

function pickupNote(
  { collects, shown, stores }: LocationDraft,
  { pickup }: LocationModel.locationResult,
) {
  if (!shown) {
    return pickup ? (
      <span className="text-destructive">
        Saving also stops order pickup, which needs the opening hours. Orders
        already placed stay to pick up.
      </span>
    ) : (
      "Needs the address and the opening hours above."
    );
  }
  if (collects) {
    return stores.length
      ? "Customers of the stores above can collect their order here for free, when it holds everything they order."
      : "No store sells from this location yet: pick one in Sold By.";
  }
  return pickup
    ? "Off once saved. Orders already placed stay to pick up: this page then lists them."
    : "Let customers collect their order here for free, instead of having it shipped.";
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
  const { navigate, refresh } = useRouter();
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
        toast.warning("Location saved.", {
          description: `${missedCount(data)} to collect while it is closed for pickup, listed at the top of this page.`,
        });
      } else {
        toast.success("Location saved.");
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
        { label: "Settings", to: "/settings" },
        { label: "Locations", to: "/settings/locations" },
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
              <CardTitle>Location</CardTitle>
              <CardDescription>
                A warehouse or a shop that holds stock. The address is optional,
                and customers see it with the opening hours.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <FieldGroup>
                <form.AppField name="name">
                  {(field) => (
                    <field.TextField
                      autoComplete="off"
                      label={titled("Name", "name")}
                    />
                  )}
                </form.AppField>
                <form.Field name="address.country">
                  {(field) => (
                    <Picker<StoreModel.country>
                      empty="No country found."
                      id="address.country"
                      items={BY_NAME}
                      label="Country"
                      nameOf={countryName}
                      onChange={field.handleChange}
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
                      label={titled("Address", "address")}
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
                      placeholder="12 rue Mercière"
                      value={state.value}
                    />
                  )}
                </form.AppField>
                <form.AppField name="address.line2">
                  {(field) => (
                    <field.TextField
                      autoComplete="off"
                      label="Apartment, floor, building"
                    />
                  )}
                </form.AppField>
                <div className="grid gap-4 sm:grid-cols-[8rem_1fr]">
                  <form.AppField name="address.postalCode">
                    {(field) => (
                      <field.TextField autoComplete="off" label="Postal code" />
                    )}
                  </form.AppField>
                  <form.AppField name="address.city">
                    {(field) => (
                      <field.TextField autoComplete="off" label="City" />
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
                      <CardTitle>{titled("Sold By", "stores")}</CardTitle>
                      <CardDescription>
                        {values.stores.length
                          ? "These stores sell what this location holds. It comes last in Stock from for a store you add: change the order on the page of the store."
                          : "No store sells from it. Pick the stores that sell what it holds."}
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
                      <CardTitle>{titled("Opening Hours", "week")}</CardTitle>
                      <CardDescription>
                        {hoursNote(values.shown, saved)}
                      </CardDescription>
                      <CardAction>
                        <form.Field name="shown">
                          {(field) => (
                            <Switch
                              aria-label="Show opening hours"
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
                          empty="No time zone found."
                          id="timeZone"
                          items={TIME_ZONES}
                          label={titled("Time zone", "timeZone")}
                          nameOf={zoneName}
                          onChange={(timeZone) =>
                            form.setFieldValue("timeZone", timeZone)
                          }
                          value={values.timeZone}
                        />
                      </CardContent>
                    ) : null}
                  </Card>
                  {values.shown ? (
                    <Card>
                      <CardHeader>
                        <CardTitle>
                          {titled("Special Dates", "exceptions")}
                        </CardTitle>
                        <CardDescription>
                          Holidays or other hours, instead of the usual week.
                          Orders to ship stay open while the location is closed,
                          pickups wait for the next opening.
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
                        {titled("Order Pickup", "collects")}
                      </CardTitle>
                      <CardDescription>
                        {pickupNote(values, saved)}
                      </CardDescription>
                      <CardAction>
                        <form.Field name="collects">
                          {(field) => (
                            <Switch
                              aria-label="Let customers collect their orders"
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
                                    label={titled("Ready within", "readyTime")}
                                  />
                                )}
                              </form.AppField>
                              <form.AppField name="readyUnit">
                                {(field) => (
                                  <field.SelectField
                                    items={READY_UNITS}
                                    label="Unit"
                                    onChange={(unit) =>
                                      field.handleChange(unit as ReadyUnit)
                                    }
                                  />
                                )}
                              </form.AppField>
                            </div>
                            <FieldDescription>
                              Customers pick a time from there, during your
                              opening hours. Under a day, it counts from the
                              opening when you are closed; what cannot be ready
                              before closing is ready the next time you open, up
                              to two hours after.
                            </FieldDescription>
                          </div>
                          <form.AppField name="instructions">
                            {(field) => (
                              <field.TextareaField
                                description="Optional. Everyone can read it on your site, as written, in every language: leave door codes out."
                                label={titled(
                                  "How to collect it",
                                  "instructions",
                                )}
                                placeholder="Ring at the blue door, at the end of the courtyard."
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
              <CardTitle>New Orders</CardTitle>
              <CardDescription>
                Tell the people who prepare orders here as soon as one is paid.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form.AppField name="alertEmail">
                {(field) => (
                  <field.TextField
                    autoComplete="off"
                    description="One email per order to prepare here, with its items and its pickup time. Leave it empty for no email. To hear new orders ring, keep Orders open on the To Prepare tab and turn its sound on."
                    label={titled("Send new orders to", "alertEmail")}
                    placeholder="kitchen@your-shop.com"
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
                    <CardTitle>Customers See</CardTitle>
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
              <CardTitle>Delete Location</CardTitle>
              <CardDescription>{DELETE_NOTE}</CardDescription>
            </CardHeader>
            <CardContent>
              <ConfirmDelete
                description={DELETE_NOTE}
                kind="Location"
                name={saved.name}
                onConfirm={async () => {
                  const { error } = await place.delete();
                  if (error) {
                    toastRefusal(error.value);
                    return;
                  }
                  toast.success("Location deleted.");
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
                creating={false}
                noun="Location"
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
