import type * as CollectionModel from "@rechop/server/modules/collections/model";
import type { languageCode } from "@rechop/server/modules/locales/model";
import { localeEntries, localized } from "@rechop/server/modules/locales/model";
import { DEFAULT_TAX_RATE } from "@rechop/server/modules/products/constants";
import * as ProductModel from "@rechop/server/modules/products/model";
import { Badge } from "@rechop/ui/components/badge";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@rechop/ui/components/card";
import {
  submitOnce,
  useAppForm,
  validateOnSubmitThenChange,
} from "@rechop/ui/components/form";
import { standardSchema } from "@rechop/ui/lib/schema";
import { useNavigate } from "@teyik0/furin/link";
import { t } from "elysia";
import { PackageIcon } from "lucide-react";
import { useCallback, useState } from "react";
import { flushSync } from "react-dom";
import { toast } from "sonner";

import { AiFilled, useAsk, useChatForm } from "../../../../components/chat";
import { UnsavedBar } from "../../../../components/unsaved-bar";
import { api } from "../../../../lib/api";
import type { PhotoOf } from "../../../../lib/chat-photos";
import { withAttached } from "../../../../lib/chat-photos";
import {
  formatAgo,
  formatCount,
  formatList,
  formatPrice,
  label,
} from "../../../../lib/format";
import type { Texts } from "../../../../lib/locales";
import {
  failingField,
  LanguageSwitch,
  useLocales,
  useShownLanguage,
} from "../../../../lib/locales";
import type { PriceList } from "../../../../lib/prices";
import { usePriceLists } from "../../../../lib/prices";
import { useLatest } from "../../../../lib/use-latest";
import { DetailsCard } from "./details-card";
import type { PackForm } from "./pack-chat-form";
import { filledFrom, packFormTool, packRecap } from "./pack-chat-form";
import type { Linked, PackConflict } from "./pack-conflict";
import { conflictOf, isPackProblem, PackConflictDialog } from "./pack-conflict";
import type {
  FieldErrors,
  Pack,
  PackDetails,
  VariantDraft,
} from "./pack-draft";
import {
  apartValue,
  contentsOf,
  createdVariants,
  namesMissing,
  newVariant,
  packView,
  variantDraftsOf,
  variantErrors,
  variantOperations,
} from "./pack-draft";
import { PackVariants } from "./pack-variants";
import {
  collectionChanges,
  CollectionsCard,
  DeleteProductCard,
  PerishableCard,
  problemMessage,
  ReadinessCard,
  StatusCard,
  textChecks,
  translationEdits,
} from "./product-editor";
import {
  draftsOf,
  imageOperations,
  ImagesCard,
  imagesProblem,
} from "./product-images";
import { STATUS_BADGE } from "./products-table";
import { VatCard } from "./vat-card";
import { askRate, heldText, packRateTool } from "./vat-rates";

const VARIANT_FIELD = /^variants\[(?<index>\d+)\]\./u;
const textsSchema = standardSchema(
  t.Object({ translations: localized(ProductModel.productTranslation) }),
)["~standard"];

type Translations = Texts<ProductModel.productTranslation>;

const textsOf = (pack?: Pack): Translations => {
  const texts: Translations = {};
  for (const [code, { name, description }] of localeEntries(
    pack?.translations ?? {},
  )) {
    texts[code] = { name, description };
  }
  return texts;
};

function PackHeader({ pack }: { pack: PackDetails }) {
  const [cover] = pack.images;
  const lists = usePriceLists();
  const from = lists.flatMap((list) => {
    const prices = pack.variants.flatMap(({ fromPrice }) =>
      fromPrice[list.id] === undefined ? [] : [fromPrice[list.id] as number],
    );
    return prices.length
      ? [`From ${formatPrice(Math.min(...prices), list.currency)}`]
      : [];
  });
  const counts = pack.variants.map(({ available, choice }) =>
    choice ? null : available,
  );
  const assemblable = counts.includes(null)
    ? null
    : Math.max(...(counts as number[]));
  const facts = [
    ...new Set(from),
    `${pack.variants.length} variant${pack.variants.length === 1 ? "" : "s"}`,
    assemblable === null
      ? null
      : `${pack.variants.length > 1 ? "Up to " : ""}${formatCount(assemblable)} available now`,
    `Updated ${formatAgo(pack.updatedAt)}`,
  ].filter(Boolean);
  return (
    <div className="flex items-center gap-4 @3xl/main:col-span-2">
      {cover ? (
        <img
          alt=""
          className="size-16 shrink-0 rounded-xl border object-cover"
          height={64}
          src={cover.urlThumb}
          width={64}
        />
      ) : null}
      <div className="grid min-w-0 gap-1">
        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="truncate text-2xl font-semibold tracking-tight first-letter:uppercase">
            {pack.name}
          </h1>
          <Badge>
            <PackageIcon data-icon="inline-start" />
            Pack
          </Badge>
          <Badge className={STATUS_BADGE[pack.status]}>
            {label(pack.status)}
          </Badge>
        </div>
        <p className="text-muted-foreground flex flex-wrap gap-x-4 text-sm">
          <span className="font-mono text-xs leading-5">
            /products/{pack.slug}
          </span>
          {facts.map((fact) => (
            <span key={fact}>{fact}</span>
          ))}
        </p>
      </div>
    </div>
  );
}

const stockDetail = (pack?: PackDetails) => {
  if (!pack) {
    return "Checked on first save";
  }
  return pack.stockState === "out"
    ? "Can’t be assembled now"
    : "Can be assembled";
};

function Readiness({
  pack,
  values,
}: {
  pack?: PackDetails;
  values: {
    images: unknown[];
    translations: Translations;
    variants: VariantDraft[];
  };
}) {
  const { locale, locales } = useLocales();
  const { name = "", description = "" } = values.translations[locale] ?? {};
  const options = values.variants.flatMap(({ slots }) =>
    slots.flatMap((slot) => slot.options),
  );
  const unpublished = options.filter(
    ({ product }) => product && product.status !== "PUBLISHED",
  );
  const missing = namesMissing(
    values.variants,
    locales.filter(({ enabled }) => enabled).map(({ code }) => code),
  );
  const checks = [
    ...textChecks({ name, description }),
    {
      label: "Cover image",
      ok: values.images.length > 0,
      detail: "Shown in listings and at the top of the pack page",
    },
    {
      label: "Items",
      ok: options.length > 0 && unpublished.length === 0,
      detail: unpublished.length
        ? `Publish ${formatList(unpublished.map((option) => option.name))} before the pack`
        : "Every item is published",
    },
    {
      label: "Price",
      ok: values.variants.every((variant) =>
        Object.entries(variant.prices).every(([storeId, price]) => {
          const value = apartValue(variant, storeId);
          return value === null || price < value;
        }),
      ),
      detail: "Below what the items cost bought apart",
    },
    {
      label: "Stock",
      ok: pack ? pack.stockState !== "out" : false,
      detail: stockDetail(pack),
    },
    {
      label: "Variant names",
      ok: missing.length === 0,
      detail: missing.length
        ? `Missing in ${missing.map((code) => code.toUpperCase()).join(", ")}`
        : "Named in every live language",
    },
  ];
  return <ReadinessCard checks={checks} />;
}

type PackFields = ReturnType<typeof blankFields>;

const blankFields = () => ({
  translations: {} as Translations,
  status: "DRAFT" as ProductModel.productStatus,
  taxRate: DEFAULT_TAX_RATE as ProductModel.taxRate | null,
  perishable: false,
  images: draftsOf([]),
  collectionIds: [] as string[],
  variants: [newVariant()],
});

const save = async (
  saved: PackDetails | undefined,
  value: PackFields,
  lists: PriceList[],
  locale: languageCode,
) =>
  saved
    ? await api.products({ id: saved.id }).patch(
        Object.fromEntries(
          Object.entries({
            translations: translationEdits(textsOf(saved), value.translations),
            status: value.status === saved.status ? undefined : value.status,
            taxRate:
              value.taxRate === saved.taxRate ? undefined : value.taxRate,
            perishable:
              value.perishable === saved.perishable
                ? undefined
                : value.perishable,
            images: imageOperations(saved.images, value.images),
            collections: collectionChanges(
              saved.collectionIds,
              value.collectionIds,
            ),
            variants: variantOperations(
              variantDraftsOf(saved, locale),
              value.variants,
              lists,
              value.images,
            ),
          }).filter(([, field]) => field !== undefined),
        ),
        { headers: { "x-version": saved.version } },
      )
    : await api.products.post({
        kind: "BUNDLE",
        translations: localeEntries(value.translations).map(([code, text]) => ({
          locale: code,
          ...text,
        })),
        status: value.status,
        taxRate: value.taxRate,
        perishable: value.perishable,
        images: imageOperations([], value.images).create,
        collectionIds: value.collectionIds,
        variants: createdVariants(value.variants, lists, value.images),
      });

const textErrors = (translations: Translations): FieldErrors => {
  const result = textsSchema.validate({ translations });
  if (result instanceof Promise || !result.issues) {
    return {};
  }
  return Object.fromEntries(
    result.issues
      .toReversed()
      .map(({ message, path = [] }) => [path.join("."), { message }]),
  );
};

const imagesError = ({ images, status }: PackFields): FieldErrors => {
  const message = imagesProblem(images, status);
  return message ? { images: { message } } : {};
};

const packErrors = (
  value: PackFields,
  live: languageCode[],
  lists: PriceList[],
  saved: PackDetails | undefined,
): FieldErrors => ({
  ...textErrors(value.translations),
  ...imagesError(value),
  ...variantErrors(value.variants, live, lists, saved?.variants),
});

const messagesOf = (
  fieldMeta: Record<string, { errors: unknown[] } | undefined>,
) =>
  Object.fromEntries(
    Object.entries(fieldMeta).flatMap(([name, meta]) => {
      const [first] = meta?.errors ?? [];
      return first && typeof first === "object" && "message" in first
        ? [[name, String(first.message)]]
        : [];
    }),
  );

export function PackEditor({
  initialCollections,
  pack,
  vatExempt,
}: {
  initialCollections: CollectionModel.collectionResult[];
  pack?: PackDetails;
  vatExempt: boolean | undefined;
}) {
  const navigate = useNavigate();
  const { draftOf, locale, locales, withText } = useLocales();
  const lists = usePriceLists();
  const { shown, setShown, showFirstError } = useShownLanguage();
  const live = [
    ...new Set([
      locale,
      ...locales.filter(({ enabled }) => enabled).map(({ code }) => code),
    ]),
  ];
  const [saved, setSaved] = useState(pack);
  const [collections, setCollections] = useState(initialCollections);
  const [conflict, setConflict] = useState<PackConflict | null>(null);
  const [blank] = useState(() => fieldsOf());
  const [selectedKey, setSelectedKey] = useState(blank.variants[0]?.key);

  function fieldsOf(current?: PackDetails): PackFields {
    const fields = {
      ...blankFields(),
      translations: draftOf({ name: "", description: "" }, textsOf(current)),
    };
    return current
      ? {
          ...fields,
          status: current.status,
          taxRate: current.taxRate,
          perishable: current.perishable,
          images: draftsOf(current.images),
          collectionIds: current.collectionIds,
          variants: variantDraftsOf(current, locale),
        }
      : fields;
  }

  const form = useAppForm({
    defaultValues: saved ? fieldsOf(saved) : blank,
    validationLogic: validateOnSubmitThenChange,
    validators: {
      onDynamic: ({ value }) => {
        const fields = packErrors(value, live, lists, saved);
        return Object.keys(fields).length ? { fields } : undefined;
      },
    },
    onSubmitInvalid: (submit) => {
      const failing = failingField(submit.formApi.state.fieldMeta);
      const index = VARIANT_FIELD.exec(failing ?? "")?.groups?.index;
      const variant = submit.value.variants[Number(index)];
      if (variant) {
        flushSync(() => setSelectedKey(variant.key));
      }
      showFirstError(submit);
    },
    onSubmit: async ({ value, formApi }) => {
      const { data, error } = await save(saved, value, lists, locale);
      if (error) {
        if (isPackProblem(error.value)) {
          setConflict(conflictOf(error.value, linkOf));
          return;
        }
        toast.error(problemMessage(error.value));
        return;
      }
      if (data.kind !== "BUNDLE") {
        toast.error("This editor saves packs, not single products.");
        return;
      }
      const view = packView(data, locale);
      const index = value.variants.findIndex(({ key }) => key === selectedKey);
      setSaved(view);
      formApi.reset(fieldsOf(view));
      setSelectedKey(view.variants[Math.max(index, 0)]?.id);
      toast.success(saved ? "Pack saved." : "Pack created.");
      if (view.slug !== saved?.slug) {
        await navigate({
          to: "/products/:slug",
          params: { slug: view.slug },
          replace: true,
        });
      }
    },
  });

  useLatest(form, saved, pack, (loaded) => {
    const index = form.state.values.variants.findIndex(
      ({ key }) => key === selectedKey,
    );
    setSaved(loaded);
    form.reset(fieldsOf(loaded));
    setSelectedKey(loaded.variants[Math.max(index, 0)]?.id);
  });

  const reloadSaved = async () => {
    if (!saved) {
      return;
    }
    const { data, error } = await api
      .products({ id: saved.id })
      .get({ query: { locale } });
    if (error) {
      toast.error(problemMessage(error.value));
      return;
    }
    const product = data;
    if (product.kind !== "BUNDLE") {
      return;
    }
    const view = packView(product, locale);
    setSaved(view);
    if (!form.state.isDirty) {
      form.reset(fieldsOf(view));
    }
  };

  const toForm = useCallback(
    async (
      { addPhotos, translations, variants, ...others }: Partial<PackForm>,
      photoOf: PhotoOf,
    ) => {
      const rest = {
        ...others,
        ...(addPhotos && {
          images: withAttached(
            form.getFieldValue("images"),
            addPhotos,
            photoOf,
            ProductModel.MAX_IMAGES_PER_PRODUCT,
          ),
        }),
      };
      const texts = { ...form.getFieldValue("translations") };
      for (const { locale: code, name, description } of translations ?? []) {
        texts[code] = { name, description };
      }
      const filled = translations ? { ...rest, translations: texts } : rest;
      if (!variants) {
        return filled;
      }
      return {
        ...filled,
        variants: await filledFrom(
          variants,
          async (ids) => {
            const { data, error } = await api.products.components.get({
              query: { ids },
            });
            if (error) {
              throw new Error(problemMessage(error.value));
            }
            return data;
          },
          locale,
          form.getFieldValue("variants"),
        ),
      };
    },
    [form, locale],
  );
  const recap = useCallback(
    () => ({
      perishable: form.getFieldValue("perishable"),
      images: form.getFieldValue("images").length,
      ...packRecap(form.getFieldValue("variants")),
    }),
    [form],
  );
  const ask = useAsk();
  const rateFilled = useChatForm(form, packRateTool);
  const aiFilled = useChatForm(form, { ...packFormTool, toForm, recap });

  const languageSwitch = (
    <form.Subscribe selector={(state) => state.fieldMeta}>
      {(fieldMeta) => (
        <LanguageSwitch
          fieldMeta={fieldMeta}
          onChange={setShown}
          value={shown}
        />
      )}
    </form.Subscribe>
  );

  const linkOf = (id: string): Linked | undefined => {
    const option = form
      .getFieldValue("variants")
      .flatMap(({ slots }) => slots.flatMap(({ options }) => options))
      .find(({ product }) => product?.id === id);
    return option?.product
      ? {
          id,
          name: option.name,
          slug: option.product.slug,
          status: option.product.status,
        }
      : undefined;
  };

  return (
    <form
      {...submitOnce(form)}
      className="mx-auto grid w-full max-w-6xl items-start gap-6 @3xl/main:grid-cols-[minmax(0,1fr)_20rem]"
      noValidate
    >
      {saved ? (
        <PackHeader pack={saved} />
      ) : (
        <h1 className="text-2xl font-semibold tracking-tight @3xl/main:col-span-2">
          New Pack
        </h1>
      )}

      <form.Subscribe selector={(state) => state.isSubmitting}>
        {(busy) => (
          <fieldset className="contents" disabled={busy}>
            <div className="grid min-w-0 gap-6">
              <DetailsCard
                aiFilled={aiFilled.has("translations")}
                fields="translations"
                form={form}
                languageSwitch={languageSwitch}
                noun="pack"
                onText={(code, key, text) =>
                  form.setFieldValue("translations", (texts) =>
                    withText(texts, code, {
                      name: "",
                      description: "",
                      ...texts[code],
                      [key]: text,
                    }),
                  )
                }
                placeholder={(code, key) => {
                  if (code !== locale) {
                    return form.getFieldValue("translations")[locale]?.[key];
                  }
                  return key === "name" ? "e.g. discovery box" : undefined;
                }}
                shown={shown}
              />

              <form.Field name="images">
                {(field) => (
                  <ImagesCard
                    description="For the pack itself. Drag to reorder: the first is the cover. Items keep their own photos, shown in “Dans ce coffret”."
                    disabled={busy}
                    error={messagesOf({ images: field.state.meta }).images}
                    filled={aiFilled.has("images")}
                    onChange={field.handleChange}
                    value={field.state.value}
                  />
                )}
              </form.Field>

              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center">
                    Pack Variants
                    <AiFilled when={aiFilled.has("variants")} />
                  </CardTitle>
                  <CardDescription>
                    Each variant is a set of items, fixed or for the customer to
                    choose. Its stock follows its contents.
                  </CardDescription>
                  <CardAction>{languageSwitch}</CardAction>
                </CardHeader>
                <CardContent>
                  <form.Field name="variants">
                    {(field) => (
                      <form.Subscribe
                        selector={(state) =>
                          [state.fieldMeta, state.values.images] as const
                        }
                      >
                        {([fieldMeta, images]) => (
                          <PackVariants
                            errors={messagesOf(fieldMeta)}
                            images={images}
                            onAssembled={reloadSaved}
                            onChange={field.handleChange}
                            onImages={(next) =>
                              form.setFieldValue("images", next)
                            }
                            onSelect={setSelectedKey}
                            pack={saved}
                            selectedKey={selectedKey}
                            shown={shown}
                            value={field.state.value}
                          />
                        )}
                      </form.Subscribe>
                    )}
                  </form.Field>
                </CardContent>
              </Card>
            </div>

            <aside className="grid gap-6 @3xl/main:sticky @3xl/main:top-16">
              <form.Field name="status">
                {(field) => (
                  <StatusCard
                    filled={aiFilled.has("status")}
                    hint="A pack goes live only once every item in it is published."
                    onChange={field.handleChange}
                    value={field.state.value}
                  />
                )}
              </form.Field>

              <Card>
                <CardHeader>
                  <CardTitle>Pack</CardTitle>
                  <CardDescription>
                    Packs have no category: shoppers find them through
                    collections. Each item keeps its own page and stock.
                  </CardDescription>
                </CardHeader>
              </Card>

              <form.AppField name="taxRate">
                {(field) => (
                  <form.Subscribe
                    selector={({ values: { translations, variants } }) => ({
                      text: translations[locale],
                      variants,
                    })}
                  >
                    {({ text, variants }) => {
                      const contents = contentsOf(variants, lists);
                      return (
                        <VatCard
                          contents={contents}
                          filled={
                            aiFilled.has("taxRate") || rateFilled.has("taxRate")
                          }
                          onAsk={() =>
                            ask(askRate("pack", text, heldText(contents)))
                          }
                          onChange={field.handleChange}
                          unnamed={!text?.name.trim()}
                          value={field.state.value}
                          vatExempt={vatExempt}
                        />
                      );
                    }}
                  </form.Subscribe>
                )}
              </form.AppField>

              <form.Field name="perishable">
                {(field) => (
                  <PerishableCard
                    filled={aiFilled.has("perishable")}
                    onChange={field.handleChange}
                    value={field.state.value}
                  />
                )}
              </form.Field>

              <form.Field name="collectionIds">
                {(field) => (
                  <CollectionsCard
                    collections={collections}
                    filled={aiFilled.has("collectionIds")}
                    onChange={field.handleChange}
                    onCollections={setCollections}
                    onDeleted={(id) =>
                      flushSync(() =>
                        setSaved(
                          (current) =>
                            current && {
                              ...current,
                              collectionIds: current.collectionIds.filter(
                                (other) => other !== id,
                              ),
                            },
                        ),
                      )
                    }
                    pack
                    value={field.state.value}
                  />
                )}
              </form.Field>

              <form.Subscribe selector={(state) => state.values}>
                {(values) => <Readiness pack={saved} values={values} />}
              </form.Subscribe>

              {saved ? (
                <DeleteProductCard
                  description="Past orders keep their lines. Items and their stock stay untouched."
                  noun="Pack"
                  onConflict={(problem) =>
                    setConflict(conflictOf(problem, linkOf, "deleted"))
                  }
                  product={saved}
                />
              ) : null}
            </aside>
          </fieldset>
        )}
      </form.Subscribe>

      <PackConflictDialog
        conflict={conflict}
        onClose={() => setConflict(null)}
        subject={saved?.name ?? "This pack"}
      />

      <form.Subscribe selector={(state) => state.isDefaultValue}>
        {(isDefault) =>
          saved && isDefault ? null : (
            <UnsavedBar
              creating={
                saved ? undefined : { action: "Create Pack", title: "New pack" }
              }
              onDiscard={isDefault ? undefined : () => form.reset()}
            />
          )
        }
      </form.Subscribe>
    </form>
  );
}
