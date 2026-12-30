import { ParaglideMessage } from "@inlang/paraglide-js-react";
import type { languageCode } from "@rechop/server/modules/locales/model";
import { MAX_LOCATION_NAME } from "@rechop/server/modules/locations/constants";
import { CURRENCIES } from "@rechop/server/modules/price-lists/constants";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@rechop/ui/components/alert-dialog";
import { Button } from "@rechop/ui/components/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@rechop/ui/components/card";
import { Checkbox } from "@rechop/ui/components/checkbox";
import {
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@rechop/ui/components/field";
import {
  focusFirstError,
  submitOnce,
  useAppForm,
} from "@rechop/ui/components/form";
import { useQuery } from "@teyik0/furin/client";
import { useRouter } from "@teyik0/furin/link";
import { PlusIcon } from "lucide-react";
import { useCallback, useMemo, useState, useTransition } from "react";
import { toast } from "sonner";

import { AiFilled, useChatForm } from "../../../../../../components/chat";
import { Link, useNavigate } from "../../../../../../components/link";
import { RequiredNote } from "../../../../../../components/required-note";
import { StoreNameFields } from "../../../../../../components/store-name-fields";
import { toastProblem } from "../../../../../../components/toaster";
import { UnsavedBar } from "../../../../../../components/unsaved-bar";
import { api } from "../../../../../../lib/api";
import type { PhotoOf } from "../../../../../../lib/chat-photos";
import { languageName, plural } from "../../../../../../lib/format";
import { useLocales } from "../../../../../../lib/locales";
import { priceGroups } from "../../../../../../lib/prices";
import { useLatest } from "../../../../../../lib/use-latest";
import { m } from "../../../../../../paraglide/messages";
import { photosOf, readyToSend } from "./gallery-draft";
import { SoldLocationsField } from "./sold-locations-field";
import type { StoreForm } from "./store-chat-form";
import {
  filledStore,
  shownStore,
  storeFormSchema,
  storeFormTool,
} from "./store-chat-form";
import type { OpenStore, SavedStore, StoreFields } from "./store-draft";
import {
  losses,
  priceHint,
  priceKey,
  priceOptions,
  pricesOfKey,
  startingPrices,
  storeEdits,
} from "./store-draft";
import { StoreGallery } from "./store-gallery";

const CURRENCY_ITEMS = CURRENCIES.map((code) => ({ label: code, value: code }));

const ASSORTMENT_ITEMS = [
  { label: m.stores_assortment_all, value: "ALL" },
  { label: m.stores_assortment_selected, value: "SELECTED" },
];

const ASSORTMENT_HINTS = {
  ALL: m.stores_assortment_all_hint,
  SELECTED: m.stores_assortment_selected_hint,
};

const assortmentHint = (
  assortment: StoreFields["assortment"],
  store?: SavedStore,
) =>
  assortment === "SELECTED" && store?.assortment === "SELECTED"
    ? m.stores_assortment_kept_hint()
    : ASSORTMENT_HINTS[assortment]();

const inOrder = (codes: languageCode[], live: languageCode[]) =>
  live.filter((code) => codes.includes(code));

const fieldsOf = (store: OpenStore, live: languageCode[]): StoreFields => ({
  name: store.name,
  handle: store.handle,
  currency: store.currency,
  locales: inOrder(
    store.locales.map(({ code }) => code),
    live,
  ),
  defaultLocale: store.locales.find(({ isDefault }) => isDefault)?.code ?? "en",
  locations: [...store.locations],
  prices: null,
  assortment: store.assortment,
  gallery: photosOf(store.gallery),
});

function StoreFacts({ store }: { store: SavedStore }) {
  const countries = store.shipping.length;
  const facts = [
    [m.common_handle(), store.handle],
    [m.stores_currency(), store.currency],
  ];
  return (
    <Card>
      <CardHeader>
        <CardTitle>{m.stores_about()}</CardTitle>
        <CardDescription>{m.stores_about_note()}</CardDescription>
      </CardHeader>
      <CardContent>
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1.5 text-sm">
          {facts.map(([term, value]) => (
            <div className="contents" key={term}>
              <dt className="text-muted-foreground">{term}</dt>
              <dd className="break-all">{value}</dd>
            </div>
          ))}
          <dt className="text-muted-foreground">{m.stores_ships_to_fact()}</dt>
          <dd>
            <Link
              className="underline underline-offset-4"
              to="/settings/shipping"
            >
              {countries
                ? m.stores_countries(plural(countries))
                : m.stores_ships_nowhere()}
            </Link>
          </dd>
        </dl>
      </CardContent>
    </Card>
  );
}

export function StoreEditor({ store: loaded }: { store?: OpenStore }) {
  const navigate = useNavigate();
  const { refresh } = useRouter();
  const { data: stores } = useQuery(api.stores.get.live());
  const { data: locations = [] } = useQuery(api.locations.get.live());
  const lists = useMemo(() => priceGroups(stores ?? []), [stores]);
  const names = new Map(stores?.map(({ id, name }) => [id, name]));
  const { locale, locales } = useLocales();
  const live = locales.filter(({ enabled }) => enabled).map(({ code }) => code);
  const liveCodes = live.join();
  const languages = locales.map(({ code }) => code);
  const codes = languages.join();
  const [saved, setSaved] = useState(loaded);
  const sharing = loaded?.sharesPricesWith;
  const store = useMemo(
    () =>
      saved && {
        ...saved,
        sharesPricesWith: sharing ?? saved.sharesPricesWith,
      },
    [saved, sharing],
  );
  const [asked, setAsked] = useState<{
    lost: string[];
    value: StoreFields;
  } | null>(null);
  const [saving, startSaving] = useTransition();
  const [blank] = useState((): StoreFields => {
    const currency = lists[0]?.currency ?? "EUR";
    return {
      name: "",
      handle: "",
      currency,
      locales: live,
      defaultLocale: locale,
      prices: startingPrices(lists, currency),
      assortment: "ALL",
      locations: locations.slice(0, 1).map(({ id }) => id),
      gallery: [],
    };
  });

  const form = useAppForm({
    defaultValues: store ? fieldsOf(store, live) : blank,
    onSubmitInvalid: focusFirstError,
    onSubmit: async ({ value }) => {
      if (store) {
        const { data, error } = await api.stores.get();
        if (error) {
          toastProblem(error.value);
          return;
        }
        const current = data.find(({ id }) => id === store.id) ?? store;
        const lost = losses(current, storeEdits(store, value, languages));
        if (lost.length) {
          setAsked({ lost, value });
          return;
        }
      }
      await save(value);
    },
  });

  useLatest(form, saved, loaded, (latest) => {
    setSaved(latest);
    form.reset(fieldsOf(latest, live));
  });

  const save = async ({ gallery, ...value }: StoreFields) => {
    if (!store) {
      const { data, error } = await api.stores.post({
        ...value,
        prices: value.prices ?? {},
      });
      if (error) {
        toastProblem(error.value);
        return;
      }
      toast.success(m.stores_created({ name: data.name }), {
        description: value.newLocation
          ? m.stores_created_location({ location: value.newLocation })
          : undefined,
      });
      await navigate({ to: "/settings/stores", replace: true });
      await refresh();
      return;
    }
    const existing = value.locations.filter((id) =>
      locations.some((location) => location.id === id),
    );
    const photos = await readyToSend(gallery);
    if (photos instanceof Error) {
      toast.error(photos.message);
      return;
    }
    const { data, error } = await api
      .stores({ storeId: store.id })
      .patch(
        storeEdits(
          store,
          { ...value, locations: existing, gallery: photos },
          languages,
        ),
        { headers: { "x-version": store.version } },
      );
    if (error) {
      toastProblem(error.value);
      await refresh();
      return;
    }
    setSaved(data);
    form.reset(fieldsOf(data, live));
    toast.success(m.stores_saved());
    await refresh();
  };

  const toForm = useCallback(
    (fields: Partial<StoreForm>, photoOf: PhotoOf) => ({
      ...filledStore(fields, form.state.values, {
        languages: codes.split(",") as languageCode[],
        lists,
        live: liveCodes.split(",") as languageCode[],
        locations: locations.map(({ id }) => id),
        photoOf,
        store,
      }),
    }),
    [codes, form, lists, liveCodes, locations, store],
  );
  const recap = useCallback(() => shownStore(form.state.values), [form]);
  const aiFilled = useChatForm(form, {
    ...storeFormTool,
    schema: storeFormSchema(Boolean(store)),
    toForm,
    recap,
  });
  const label = (text: string, field: keyof StoreFields) => (
    <>
      {text}
      <AiFilled when={aiFilled.has(field)} />
    </>
  );

  const serve = (code: languageCode, checked: boolean) => {
    const served = inOrder(
      checked
        ? [...form.getFieldValue("locales"), code]
        : form.getFieldValue("locales").filter((other) => other !== code),
      live,
    );
    form.setFieldValue("locales", served);
    const [first] = served;
    if (first && !served.includes(form.getFieldValue("defaultLocale"))) {
      form.setFieldValue("defaultLocale", first);
    }
  };

  return (
    <form
      {...submitOnce(form)}
      className="mx-auto grid w-full max-w-3xl gap-6 pb-20"
      noValidate
    >
      <h1 className="text-2xl font-semibold tracking-tight">
        {store ? store.name : m.stores_new()}
      </h1>
      <form.Subscribe selector={(state) => state.isSubmitting}>
        {(busy) => (
          <fieldset className="contents" disabled={busy || saving}>
            <Card>
              <CardHeader>
                <CardTitle>{m.stores_details()}</CardTitle>
                <CardDescription>{m.stores_details_note()}</CardDescription>
              </CardHeader>
              <CardContent>
                <FieldGroup>
                  <RequiredNote />
                  <StoreNameFields
                    aiFilled={aiFilled}
                    fields={{ name: "name", handle: "handle" }}
                    form={form}
                    placeholder={m.stores_name_placeholder()}
                    withHandle={!store}
                  />
                </FieldGroup>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>{m.stores_languages()}</CardTitle>
                <CardDescription>
                  <ParaglideMessage
                    markup={{
                      link: ({ children }) => (
                        <Link
                          className="underline underline-offset-4"
                          to="/settings"
                        >
                          {children}
                        </Link>
                      ),
                    }}
                    message={m.stores_languages_note}
                  />
                </CardDescription>
              </CardHeader>
              <CardContent>
                <FieldGroup>
                  <form.Field
                    name="locales"
                    validators={{
                      onSubmit: ({ value }) =>
                        value.length
                          ? undefined
                          : { message: m.stores_language_missing() },
                    }}
                  >
                    {({ state }) => (
                      <Field data-invalid={!state.meta.isValid}>
                        <FieldLabel required>
                          {label(m.stores_served_in(), "locales")}
                        </FieldLabel>
                        <div className="flex flex-wrap gap-x-5 gap-y-2">
                          {live.map((code) => (
                            <label
                              className="flex items-center gap-2 text-sm"
                              key={code}
                            >
                              <Checkbox
                                checked={state.value.includes(code)}
                                name="locales"
                                onCheckedChange={(checked) =>
                                  serve(code, checked)
                                }
                              />
                              {languageName(code)}
                            </label>
                          ))}
                        </div>
                        <FieldError errors={state.meta.errors} />
                      </Field>
                    )}
                  </form.Field>
                  <form.Subscribe selector={(state) => state.values.locales}>
                    {(served) =>
                      served.length > 1 ? (
                        <form.AppField name="defaultLocale">
                          {(field) => (
                            <field.SelectField
                              description={m.stores_default_language_hint()}
                              items={served.map((code) => ({
                                label: languageName(code),
                                value: code,
                              }))}
                              label={label(
                                m.stores_default_language(),
                                "defaultLocale",
                              )}
                              required
                            />
                          )}
                        </form.AppField>
                      ) : null
                    }
                  </form.Subscribe>
                </FieldGroup>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>{m.stores_sells()}</CardTitle>
                <CardDescription>{m.stores_sells_note()}</CardDescription>
              </CardHeader>
              <CardContent>
                <FieldGroup>
                  {store ? null : (
                    <form.AppField name="currency">
                      {(field) => (
                        <field.SelectField
                          items={CURRENCY_ITEMS}
                          label={label(m.stores_currency(), "currency")}
                          onChange={(code) => {
                            const currency = code as StoreFields["currency"];
                            field.handleChange(currency);
                            form.setFieldValue(
                              "prices",
                              startingPrices(lists, currency),
                            );
                          }}
                          required
                        />
                      )}
                    </form.AppField>
                  )}
                  <form.Subscribe selector={(state) => state.values.currency}>
                    {(currency) => (
                      <form.AppField name="prices">
                        {(field) => (
                          <field.SelectField
                            description={priceHint(field.state.value, store)}
                            items={priceOptions({
                              currency,
                              lists,
                              names,
                              prices: field.state.value,
                              store,
                            })}
                            label={label(m.stores_prices(), "prices")}
                            onChange={(key) =>
                              field.handleChange(pricesOfKey(key))
                            }
                            required
                            value={priceKey(field.state.value)}
                          />
                        )}
                      </form.AppField>
                    )}
                  </form.Subscribe>
                  <form.AppField name="assortment">
                    {(field) => (
                      <field.SelectField
                        description={assortmentHint(field.state.value, store)}
                        items={ASSORTMENT_ITEMS.map((item) => ({
                          ...item,
                          label: item.label(),
                        }))}
                        label={label(m.stores_products(), "assortment")}
                        required
                      />
                    )}
                  </form.AppField>
                  <form.Subscribe
                    selector={(state) => state.values.newLocation}
                  >
                    {(added) => (
                      <form.Field
                        name="locations"
                        validators={{
                          onSubmit: ({ fieldApi, value }) =>
                            value.length ||
                            fieldApi.form.getFieldValue("newLocation") !==
                              undefined
                              ? undefined
                              : { message: m.stores_location_missing() },
                        }}
                      >
                        {({ handleChange, state }) => (
                          <SoldLocationsField
                            after={added === undefined ? 0 : 1}
                            errors={state.meta.errors}
                            label={label(m.stores_stock_from(), "locations")}
                            locations={locations}
                            onChange={handleChange}
                            sold={state.value}
                          />
                        )}
                      </form.Field>
                    )}
                  </form.Subscribe>
                  {store ? null : (
                    <form.AppField
                      name="newLocation"
                      validators={{
                        onSubmit: ({ value }) =>
                          value === undefined || value.trim()
                            ? undefined
                            : { message: m.stores_new_location_missing() },
                      }}
                    >
                      {(field) =>
                        field.state.value === undefined ? (
                          <Button
                            className="w-fit"
                            onClick={() => field.handleChange("")}
                            size="sm"
                            type="button"
                            variant="outline"
                          >
                            <PlusIcon data-icon="inline-start" />
                            {m.stores_new_location()}
                          </Button>
                        ) : (
                          <field.TextField
                            autoComplete="off"
                            description={m.stores_new_location_hint()}
                            label={label(
                              m.stores_new_location_label(),
                              "newLocation",
                            )}
                            labelEnd={
                              <Button
                                onClick={() => field.handleChange(undefined)}
                                size="xs"
                                type="button"
                                variant="ghost"
                              >
                                {m.common_remove()}
                              </Button>
                            }
                            maxLength={MAX_LOCATION_NAME}
                            placeholder={m.stores_new_location_placeholder()}
                            required
                          />
                        )
                      }
                    </form.AppField>
                  )}
                </FieldGroup>
              </CardContent>
            </Card>

            {store ? (
              <form.Field name="gallery">
                {({ handleChange, state }) => (
                  <StoreGallery
                    disabled={busy || saving}
                    onChange={handleChange}
                    photos={state.value}
                    title={label(m.stores_gallery(), "gallery")}
                  />
                )}
              </form.Field>
            ) : null}

            {store ? <StoreFacts store={store} /> : null}
          </fieldset>
        )}
      </form.Subscribe>

      <form.Subscribe selector={(state) => state.isDefaultValue}>
        {(isDefault) =>
          store && isDefault ? null : (
            <UnsavedBar
              creating={
                store
                  ? undefined
                  : { action: m.stores_create(), title: m.stores_new_bar() }
              }
              onDiscard={isDefault ? undefined : () => form.reset()}
            />
          )
        }
      </form.Subscribe>

      <AlertDialog
        onOpenChange={(open) => {
          if (!open) {
            setAsked(null);
          }
        }}
        open={asked !== null}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{m.stores_confirm()}</AlertDialogTitle>
            <AlertDialogDescription>
              {asked?.lost.join(" ")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{m.common_cancel()}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (asked) {
                  setAsked(null);
                  startSaving(() => save(asked.value));
                }
              }}
              variant="destructive"
            >
              {m.stores_confirm_save()}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </form>
  );
}
