import type * as CollectionModel from "@spice-world/server/modules/collections/model";
import type { languageCode } from "@spice-world/server/modules/locales/model";
import { localeEntries } from "@spice-world/server/modules/locales/model";
import type * as ProductModel from "@spice-world/server/modules/products/model";
import { Badge } from "@spice-world/ui/components/badge";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@spice-world/ui/components/card";
import { FieldGroup } from "@spice-world/ui/components/field";
import { submitOnce, useAppForm } from "@spice-world/ui/components/form";
import { useNavigate } from "@teyik0/furin/link";
import { PackageIcon } from "lucide-react";
import { useState } from "react";
import { flushSync } from "react-dom";
import { toast } from "sonner";

import { api } from "../../../../lib/api";
import {
  formatAgo,
  formatCount,
  formatPrice,
  label,
} from "../../../../lib/format";
import type { Texts } from "../../../../lib/locales";
import { LanguageSwitch, useLocales } from "../../../../lib/locales";
import type { Linked, PackConflict } from "./pack-conflict";
import { conflictOf, isPackProblem, PackConflictDialog } from "./pack-conflict";
import type { Pack, PackDetails, VariantDraft } from "./pack-draft";
import {
  apartValue,
  createdVariants,
  namesMissing,
  newVariant,
  packView,
  variantDraftsOf,
  variantOperations,
  variantProblems,
} from "./pack-draft";
import { PackVariants } from "./pack-variants";
import {
  collectionChanges,
  CollectionsCard,
  DeleteProductCard,
  problemMessage,
  ReadinessCard,
  StatusCard,
  translationEdits,
  UnsavedBar,
} from "./product-editor";
import { draftsOf, imageOperations, ImagesCard } from "./product-images";
import { STATUS_BADGE } from "./products-table";

const DESCRIPTION_MIN = 80;
const LIST = new Intl.ListFormat("en");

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
  const counts = pack.variants.map(({ available, choice }) =>
    choice ? null : available,
  );
  const assemblable = counts.includes(null)
    ? null
    : Math.max(...(counts as number[]));
  const facts = [
    pack.priceMin === null ? null : `From ${formatPrice(pack.priceMin)}`,
    `${pack.variants.length} variant${pack.variants.length === 1 ? "" : "s"}`,
    assemblable === null
      ? null
      : `${pack.variants.length > 1 ? "Up to " : ""}${formatCount(assemblable)} can be assembled now`,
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
    {
      label: "Name",
      ok: Boolean(name.trim()),
      detail: name.trim() || "Required",
    },
    {
      label: "Description",
      ok: description.length >= DESCRIPTION_MIN,
      detail:
        description.length >= DESCRIPTION_MIN
          ? `${description.length} characters`
          : `${DESCRIPTION_MIN - description.length} more characters to reach ${DESCRIPTION_MIN}`,
    },
    {
      label: "Cover image",
      ok: values.images.length > 0,
      detail: "Shown in listings and at the top of the pack page",
    },
    {
      label: "Items",
      ok: options.length > 0 && unpublished.length === 0,
      detail: unpublished.length
        ? `Publish ${LIST.format(unpublished.map((option) => option.name))} before the pack`
        : "Every item is published",
    },
    {
      label: "Price",
      ok: values.variants.every((variant) => {
        const value = apartValue(variant);
        return value === null || variant.price < value;
      }),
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
  images: draftsOf([]),
  collectionIds: [] as string[],
  variants: [newVariant()],
});

const save = async (saved: PackDetails | undefined, value: PackFields) =>
  saved
    ? await api.products({ id: saved.id }).patch(
        Object.fromEntries(
          Object.entries({
            translations: translationEdits(textsOf(saved), value.translations),
            status: value.status === saved.status ? undefined : value.status,
            images: imageOperations(saved.images, value.images),
            collections: collectionChanges(
              saved.collectionIds,
              value.collectionIds,
            ),
            variants: variantOperations(saved.variants, value.variants),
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
        images: imageOperations([], value.images).create,
        collectionIds: value.collectionIds,
        variants: createdVariants(value.variants),
      });

const untranslated = (value: PackFields, live: languageCode[]) =>
  live.filter(
    (code) =>
      !(
        value.translations[code]?.name.trim() &&
        value.translations[code]?.description.trim()
      ) || namesMissing(value.variants, [code]).length,
  );

const problemsOf = (
  value: PackFields,
  locale: languageCode,
  saved: PackDetails | undefined,
  live: languageCode[],
) => [
  ...live.flatMap((code) => {
    const { name = "", description = "" } = value.translations[code] ?? {};
    return [
      ...(name.trim() ? [] : [`Name the pack in ${code.toUpperCase()}.`]),
      ...(description.trim()
        ? []
        : [`Describe the pack in ${code.toUpperCase()}.`]),
    ];
  }),
  ...(!saved && value.images.length === 0 ? ["Add a cover image."] : []),
  ...variantProblems(value.variants, locale, saved?.variants),
  ...namesMissing(
    value.variants,
    live.filter((code) => code !== locale),
  ).map((code) => `Name every variant in ${code.toUpperCase()}.`),
];

export function PackEditor({
  initialCollections,
  pack,
}: {
  initialCollections: CollectionModel.collectionResult[];
  pack?: PackDetails;
}) {
  const navigate = useNavigate();
  const { draftOf, locale, locales, withText } = useLocales();
  const [shown, setShown] = useState(locale);
  const [saved, setSaved] = useState(pack);
  const [collections, setCollections] = useState(initialCollections);
  const [conflict, setConflict] = useState<PackConflict | null>(null);
  const [blank] = useState(() => fieldsOf());

  function fieldsOf(current?: PackDetails): PackFields {
    const fields = {
      ...blankFields(),
      translations: draftOf({ name: "", description: "" }, textsOf(current)),
    };
    return current
      ? {
          ...fields,
          status: current.status,
          images: draftsOf(current.images),
          collectionIds: current.collectionIds,
          variants: variantDraftsOf(current, locale),
        }
      : fields;
  }

  const form = useAppForm({
    defaultValues: saved ? fieldsOf(saved) : blank,
    onSubmit: async ({ value, formApi }) => {
      const live = [
        ...new Set([
          locale,
          ...locales.filter(({ enabled }) => enabled).map(({ code }) => code),
        ]),
      ];
      const problems = problemsOf(value, locale, saved, live);
      if (problems.length) {
        flushSync(() => setShown(untranslated(value, live)[0] ?? locale));
        toast.error(problems.join("\n"));
        return;
      }
      const { data, error } = await save(saved, value);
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
      setSaved(view);
      formApi.reset(fieldsOf(view));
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
      action={submitOnce(form)}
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
              <Card>
                <CardHeader>
                  <CardTitle>Details</CardTitle>
                  <CardDescription>
                    What customers read in the store.
                  </CardDescription>
                  <CardAction>
                    <form.Subscribe selector={(state) => state.fieldMeta}>
                      {(fieldMeta) => (
                        <LanguageSwitch
                          fieldMeta={fieldMeta}
                          onChange={setShown}
                          value={shown}
                        />
                      )}
                    </form.Subscribe>
                  </CardAction>
                </CardHeader>
                <CardContent>
                  <FieldGroup>
                    {locales.map((language) => (
                      <fieldset
                        className="grid gap-4"
                        hidden={language.code !== shown}
                        key={language.code}
                        lang={language.code}
                      >
                        <form.AppField
                          name={`translations.${language.code}.name`}
                        >
                          {(field) => (
                            <field.TextField
                              autoComplete="off"
                              description={
                                language.enabled
                                  ? "Lowercase. The pack URL follows the name."
                                  : "Optional until this language goes live."
                              }
                              label="Name"
                              onChange={(e) =>
                                form.setFieldValue("translations", (texts) =>
                                  withText(texts, language.code, {
                                    description: "",
                                    ...texts[language.code],
                                    name: e.target.value.toLowerCase(),
                                  }),
                                )
                              }
                              placeholder={
                                language.code === locale
                                  ? "e.g. discovery box"
                                  : form.getFieldValue("translations")[locale]
                                      ?.name
                              }
                              spellCheck={false}
                              value={field.state.value ?? ""}
                            />
                          )}
                        </form.AppField>
                        <form.AppField
                          name={`translations.${language.code}.description`}
                        >
                          {(field) => (
                            <field.TextareaField
                              className="min-h-32"
                              label="Description"
                              onChange={(e) =>
                                form.setFieldValue("translations", (texts) =>
                                  withText(texts, language.code, {
                                    name: "",
                                    ...texts[language.code],
                                    description: e.target.value,
                                  }),
                                )
                              }
                              value={field.state.value ?? ""}
                            />
                          )}
                        </form.AppField>
                      </fieldset>
                    ))}
                  </FieldGroup>
                </CardContent>
              </Card>

              <form.Field name="images">
                {(field) => (
                  <ImagesCard
                    description="For the pack itself. Drag to reorder: the first is the cover. Items keep their own photos, shown in “Dans ce coffret”."
                    disabled={busy}
                    onChange={field.handleChange}
                    value={field.state.value}
                  />
                )}
              </form.Field>

              <Card>
                <CardHeader>
                  <CardTitle>Pack Variants</CardTitle>
                  <CardDescription>
                    Each variant is a set of items, fixed or for the customer to
                    choose. Its stock follows its contents.
                  </CardDescription>
                  <CardAction>
                    <form.Subscribe selector={(state) => state.fieldMeta}>
                      {(fieldMeta) => (
                        <LanguageSwitch
                          fieldMeta={fieldMeta}
                          onChange={setShown}
                          value={shown}
                        />
                      )}
                    </form.Subscribe>
                  </CardAction>
                </CardHeader>
                <CardContent>
                  <form.Field name="variants">
                    {(field) => (
                      <PackVariants
                        key={saved?.version ?? "new"}
                        onChange={field.handleChange}
                        pack={saved}
                        shown={shown}
                        value={field.state.value}
                      />
                    )}
                  </form.Field>
                </CardContent>
              </Card>
            </div>

            <aside className="grid gap-6 @3xl/main:sticky @3xl/main:top-16">
              <form.Field name="status">
                {(field) => (
                  <StatusCard
                    filled={false}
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

              <form.Field name="collectionIds">
                {(field) => (
                  <CollectionsCard
                    collections={collections}
                    filled={false}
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
              creating={!saved}
              noun="Pack"
              onDiscard={isDefault ? undefined : () => form.reset()}
            />
          )
        }
      </form.Subscribe>
    </form>
  );
}
