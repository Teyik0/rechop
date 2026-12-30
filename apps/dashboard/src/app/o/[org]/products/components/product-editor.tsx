import type * as CategoryModel from "@rechop/server/modules/categories/model";
import type * as CollectionModel from "@rechop/server/modules/collections/model";
import type { languageCode } from "@rechop/server/modules/locales/model";
import { localeEntries, localized } from "@rechop/server/modules/locales/model";
import { DEFAULT_TAX_RATE } from "@rechop/server/modules/products/constants";
import * as ProductModel from "@rechop/server/modules/products/model";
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
import { Badge } from "@rechop/ui/components/badge";
import { Button } from "@rechop/ui/components/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@rechop/ui/components/card";
import { Checkbox } from "@rechop/ui/components/checkbox";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
} from "@rechop/ui/components/field";
import {
  SelectField,
  submitOnce,
  useAppForm,
  validateOnSubmitThenChange,
} from "@rechop/ui/components/form";
import {
  ToggleGroup,
  ToggleGroupItem,
} from "@rechop/ui/components/toggle-group";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@rechop/ui/components/tooltip";
import { standardSchema } from "@rechop/ui/lib/schema";
import type { UnwrapSchema } from "elysia";
import { t } from "elysia";
import {
  CheckIcon,
  CircleAlertIcon,
  InfoIcon,
  PackageIcon,
  PlusIcon,
} from "lucide-react";
import type { ComponentProps, Dispatch, SetStateAction } from "react";
import { useCallback, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { toast } from "sonner";

import { AiFilled, useAsk, useChatForm } from "../../../../../components/chat";
import { ConfirmDelete } from "../../../../../components/confirm-delete";
import { Link, useNavigate } from "../../../../../components/link";
import { problemLines, toastProblem } from "../../../../../components/toaster";
import { UnsavedBar } from "../../../../../components/unsaved-bar";
import { api } from "../../../../../lib/api";
import type { PhotoOf } from "../../../../../lib/chat-photos";
import { withAttached } from "../../../../../lib/chat-photos";
import {
  formatAgo,
  formatCount,
  formatList,
  formatPrice,
  formatTotalStock,
  plural,
} from "../../../../../lib/format";
import type { Texts } from "../../../../../lib/locales";
import {
  LanguageSwitch,
  useLocales,
  useShownLanguage,
} from "../../../../../lib/locales";
import { usePriceLists } from "../../../../../lib/prices";
import { useLatest } from "../../../../../lib/use-latest";
import { m } from "../../../../../paraglide/messages";
import { CategoryActions, CategoryAttributes } from "./category-dialog";
import type { ProductForm } from "./chat-form";
import {
  filledDraft,
  formRecap,
  linkedIds,
  productFormTool,
} from "./chat-form";
import { CollectionDialog, ProductCollections } from "./collection-dialog";
import { DetailsCard } from "./details-card";
import type { Linked, PackConflict, PackProblem } from "./pack-conflict";
import { conflictOf, isPackProblem, PackConflictDialog } from "./pack-conflict";
import { packOnly, soldInPack, unsoldText } from "./pack-only";
import type { ImageDraft } from "./product-images";
import {
  draftsOf,
  imageOperations,
  ImagesCard,
  imagesProblem,
} from "./product-images";
import { variantName } from "./product-quick-edit";
import {
  layoutText,
  ProductVariants,
  replacedText,
  StockLayoutMenu,
  variantsProblem,
} from "./product-variants";
import type { Product } from "./product-view";
import { productText, productView } from "./product-view";
import { STATUS, STATUSES } from "./products-query";
import { STATUS_BADGE } from "./products-table";
import type { StockDraft } from "./stock";
import {
  initialShape,
  isUntracked,
  linkedStock,
  newRow,
  postBodyOf,
  replacedStocks,
  sentStock,
  settle,
  STOCK_STATE,
  stockDraft,
  stockDraftOf,
  stockOperations,
  switchLayout,
  unsentStocks,
} from "./stock";
import { StockLocationField } from "./stock-location";
import { VatCard } from "./vat-card";
import { askRate, productRateTool } from "./vat-rates";

export const STATUS_HINTS = {
  DRAFT: m.products_status_draft_hint,
  PUBLISHED: m.products_status_published_hint,
  ARCHIVED: m.products_status_archived_hint,
} satisfies Record<Product["status"], () => string>;
const STOCK_LAYOUT = {
  VARIANT: m.products_layout_variant,
  SHARED: m.products_layout_shared,
  ATTRIBUTE: m.products_layout_attribute,
  CUSTOM: m.products_layout_custom,
} satisfies Record<StockDraft["layout"], () => string>;
const stockLayoutLabel = (draft: StockDraft) =>
  isUntracked(draft) ? m.products_layout_none() : STOCK_LAYOUT[draft.layout]();
const DESCRIPTION_MIN = 80;

export const textChecks = ({
  name,
  description,
}: ProductModel.productTranslation) => [
  {
    label: m.common_name(),
    ok: name.trim().length > 0,
    detail: name.trim() || m.products_required(),
  },
  {
    label: m.common_description(),
    ok: description.length >= DESCRIPTION_MIN,
    detail:
      description.length >= DESCRIPTION_MIN
        ? m.products_characters(plural(description.length))
        : m.products_characters_left({
            ...plural(DESCRIPTION_MIN - description.length),
            min: DESCRIPTION_MIN,
          }),
  },
];
const editorBody = t.Object({
  ...t.Omit(ProductModel.patchBody, [
    "categoryId",
    "images",
    "taxRate",
    "variants",
    "inventories",
  ]).properties,
  taxRate: t.Optional(ProductModel.taxRate),
  translations: localized(productText),
  categoryId: t.String({ format: "uuid", error: () => m.categories_pick() }),
  stock: stockDraft,
});
const editorSchema = standardSchema(editorBody);
const sentSchema: typeof editorSchema = {
  "~standard": {
    ...editorSchema["~standard"],
    validate: (value) => {
      const body = value as UnwrapSchema<typeof editorBody> & {
        images: ImageDraft[];
      };
      const imageIssue = imagesProblem(body.images, body.status ?? "DRAFT");
      const unsent = unsentStocks(body.stock);
      const result = editorSchema["~standard"].validate({
        ...body,
        stock: sentStock(body.stock),
      });
      if (result instanceof Promise) {
        return result;
      }
      const issues = [
        ...(imageIssue ? [{ message: imageIssue, path: ["images"] }] : []),
        ...(result.issues ?? []).filter(
          ({ path = [] }) =>
            !(path[1] === "stocks" && unsent.has(Number(path[2]))),
        ),
      ];
      return issues.length ? { issues } : { value: body };
    },
  },
};

const categoryHint = (product: Product | undefined, categoryId: string) =>
  !product || categoryId === product.categoryId
    ? m.products_category_hint()
    : m.products_category_changed_hint();

const withPicks = (
  stock: StockDraft,
  pick: (row: StockDraft["variants"][number]) => string[],
): StockDraft => ({
  ...stock,
  variants: stock.variants.map((row) => ({
    ...row,
    attributeValueIds: pick(row),
  })),
});

type Translations = Texts<ProductModel.productTranslation>;

const textsOf = (product?: Product): Translations => {
  const texts: Translations = {};
  for (const [code, { name, description }] of localeEntries(
    product?.translations ?? {},
  )) {
    texts[code] = { name, description };
  }
  return texts;
};

const fieldsOf = (translations: Translations, product?: Product) => ({
  translations,
  status: product?.status ?? "DRAFT",
  categoryId: product?.categoryId ?? "",
  taxRate: product?.taxRate,
  perishable: product?.perishable ?? false,
  images: draftsOf(product?.images ?? []),
  stock: product
    ? stockDraftOf(product)
    : settle({ ...stockDraftOf(), variants: [newRow()] }, [], ""),
  collectionIds: product?.collectionIds ?? [],
});

export const translationEdits = (
  before: Translations,
  after: Translations,
): ProductModel.productTranslationEdits => ({
  create: localeEntries(after).flatMap(([locale, text]) =>
    before[locale] ? [] : [{ locale, ...text }],
  ),
  update: localeEntries(after).flatMap(([locale, text]) => {
    const saved = before[locale];
    const name = saved?.name === text.name ? undefined : text.name;
    const description =
      saved?.description === text.description ? undefined : text.description;
    return saved && (name ?? description) !== undefined
      ? [{ locale, name, description }]
      : [];
  }),
  delete: localeEntries(before).flatMap(([locale]) =>
    after[locale] ? [] : [locale],
  ),
});

export const collectionChanges = (before: string[], after: string[]) => {
  const add = after.filter((id) => !before.includes(id));
  const remove = before.filter((id) => !after.includes(id));
  return add.length || remove.length ? { add, remove } : undefined;
};

function patchOf(
  saved: Product,
  value: ReturnType<typeof fieldsOf>,
): ProductModel.patchBody {
  const initial = fieldsOf(textsOf(saved), saved);
  const { collectionIds, stock, translations, ...fields } = value;
  return Object.fromEntries(
    Object.entries({
      ...fields,
      translations: translationEdits(textsOf(saved), translations),
      ...stockOperations(saved, stock, value.images),
      collections: collectionChanges(saved.collectionIds, collectionIds),
      images: imageOperations(saved.images, value.images),
    }).filter(
      ([key, field]) =>
        field !== undefined && field !== initial[key as keyof typeof initial],
    ),
  );
}

export const problemMessage = (problem: Parameters<typeof problemLines>[0]) =>
  problemLines(problem).join("\n");

function postOf(
  {
    images,
    stock,
    taxRate,
    translations,
    ...fields
  }: ReturnType<typeof fieldsOf>,
  startingRate: ProductModel.taxRate | undefined,
): ProductModel.singlePostBody {
  const rate = taxRate ?? startingRate;
  return postBodyOf(
    {
      ...fields,
      ...(rate && { taxRate: rate }),
      translations: localeEntries(translations).map(([locale, text]) => ({
        locale,
        ...text,
      })),
      images: imageOperations([], images).create,
    },
    stock,
    images,
  );
}

const placedAt = (locationId: string | undefined) =>
  locationId ? { locationId } : {};

function ProductHeader({
  categoryName,
  product,
}: {
  categoryName: string;
  product: Product;
}) {
  const [cover] = product.images;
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
      <div className="grid min-w-0 grid-cols-1 gap-1">
        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="max-w-full truncate text-2xl font-semibold tracking-tight first-letter:uppercase">
            {product.name}
          </h1>
          <Badge className={STATUS_BADGE[product.status]}>
            {STATUS[product.status]()}
          </Badge>
          {packOnly(product) ? (
            <Badge variant="outline">
              <PackageIcon data-icon="inline-start" />
              {m.products_pack_only()}
            </Badge>
          ) : null}
        </div>
        {packOnly(product) ? (
          <p className="text-sm font-medium">{m.products_pack_only_hint()}</p>
        ) : null}
        <p className="text-muted-foreground flex flex-wrap gap-x-4 text-sm">
          <span className="font-mono text-xs leading-5">
            /products/{product.slug}
          </span>
          <span>{categoryName}</span>
          <span>{m.packs_updated({ ago: formatAgo(product.updatedAt) })}</span>
        </p>
      </div>
    </div>
  );
}

function PriceRanges({ product }: { product: Product }) {
  const lists = usePriceLists();
  const ranges = lists.flatMap((list) => {
    const prices = product.variants.flatMap(({ prices: priced }) =>
      priced[list.id] === undefined ? [] : [priced[list.id] as number],
    );
    if (!prices.length) {
      return [];
    }
    const [low, high] = [Math.min(...prices), Math.max(...prices)];
    return [
      {
        list,
        text:
          low === high
            ? formatPrice(low, list.currency)
            : `${formatPrice(low, list.currency)} – ${formatPrice(high, list.currency)}`,
      },
    ];
  });
  if (!ranges.length) {
    return <span className="text-muted-foreground">—</span>;
  }
  return (
    <span className="grid gap-0.5">
      {ranges.map(({ list, text }) => (
        <span key={list.id}>
          {text}
          {lists.length > 1 ? (
            <span className="text-muted-foreground text-xs"> {list.name}</span>
          ) : null}
        </span>
      ))}
    </span>
  );
}

function ListingSummary({ product }: { product: Product }) {
  const [tone, availability] = STOCK_STATE[product.stockState];
  const soldOut = product.variants.filter((v) => v.stockState === "out").length;
  const stats = [
    [m.products_price_range(), <PriceRanges key="price" product={product} />],
    [
      m.products_total_stock(),
      formatTotalStock(
        product.totalStock,
        product.stockDimension,
        product.stockCount,
      ),
    ],
    [
      m.products_availability(),
      product.stockState === "low" && soldOut > 0 ? (
        <Tooltip key="state">
          <TooltipTrigger
            render={
              <button
                className={`${tone} focus-visible:ring-ring/50 inline-flex items-center gap-1.5 rounded-sm outline-none focus-visible:ring-3`}
                type="button"
              />
            }
          >
            {availability()}
            <InfoIcon aria-hidden="true" className="size-3.5 opacity-70" />
          </TooltipTrigger>
          <TooltipContent>
            {m.products_sold_out_variants(plural(soldOut))}
          </TooltipContent>
        </Tooltip>
      ) : (
        <span className={tone} key="state">
          {availability()}
        </span>
      ),
    ],
    [
      m.products_variants(),
      `${formatCount(product.variants.length)} · ${stockLayoutLabel(stockDraftOf(product))}`,
    ],
  ] as const;
  return (
    <dl className="bg-card ring-foreground/10 grid grid-cols-2 gap-px overflow-hidden rounded-xl ring-1 @lg/main:grid-cols-4 @3xl/main:col-span-2">
      {stats.map(([term, value]) => (
        <div className="bg-card flex flex-col gap-1 px-5 py-4" key={term}>
          <dt className="text-muted-foreground text-xs">{term}</dt>
          <dd className="text-lg font-semibold tabular-nums">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function priceCheck(
  product: Product | undefined,
  stock: StockDraft,
  locale: languageCode,
) {
  const unpriced = stock.variants.filter(
    ({ deleted, prices }) => !(deleted || Object.keys(prices).length),
  );
  const saved = new Map(product?.variants.map((v) => [v.id, v]));
  const unsold = unpriced.flatMap((row, index) => {
    const variant = row.id ? saved.get(row.id) : undefined;
    return soldInPack(variant?.bundles ?? [])
      ? []
      : [
          {
            name: variant
              ? variantName(variant)
              : m.products_new_variant({ number: index + 1 }),
            bundles: variant?.bundles ?? [],
          },
        ];
  });
  const [only] = unsold;
  let detail = unpriced.length
    ? m.products_check_prices_packs()
    : m.products_check_prices_ok();
  if (only && unsold.length === 1) {
    detail = unsoldText(only.name, only.bundles, locale);
  } else if (unsold.length) {
    detail = m.products_check_prices_missing({
      names: formatList(unsold.map(({ name }) => name)),
    });
  }
  return { label: m.products_check_prices(), ok: unsold.length === 0, detail };
}

function Readiness({
  product,
  values,
}: {
  product?: Product;
  values: ReturnType<typeof fieldsOf>;
}) {
  const { locale } = useLocales();
  const { images, stock } = values;
  const { name, description } = values.translations[locale] ?? {
    name: "",
    description: "",
  };
  const checks = [
    ...textChecks({ name, description }),
    {
      label: m.products_check_cover(),
      ok: images.length > 0,
      detail: m.products_check_cover_hint(),
    },
    priceCheck(product, stock, locale),
    {
      label: m.common_stock(),
      ok: product?.stockState === "in",
      detail: product
        ? STOCK_STATE[product.stockState][1]()
        : m.products_check_first_save(),
    },
  ];
  return <ReadinessCard checks={checks} />;
}

export interface ReadinessCheck {
  detail: string;
  label: string;
  ok: boolean;
}

export function ReadinessCard({ checks }: { checks: ReadinessCheck[] }) {
  const done = checks.filter(({ ok }) => ok).length;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{m.products_readiness()}</CardTitle>
        <CardDescription className="tabular-nums">
          {m.products_readiness_done({ done, total: checks.length })}
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3">
        <div aria-hidden="true" className="flex gap-1">
          {checks.map(({ label: text, ok }) => (
            <span
              className={`h-1 flex-1 rounded-full ${ok ? "bg-success" : "bg-warning"}`}
              key={text}
            />
          ))}
        </div>
        <ul className="grid gap-3">
          {checks.map(({ detail, label: text, ok }) => (
            <li className="flex gap-2.5" key={text}>
              {ok ? (
                <CheckIcon
                  aria-label={m.products_done()}
                  className="text-success mt-0.5 size-4 shrink-0"
                />
              ) : (
                <CircleAlertIcon
                  aria-label={m.products_todo()}
                  className="text-warning mt-0.5 size-4 shrink-0"
                />
              )}
              <span className="grid">
                <span className="font-medium">{text}</span>
                <span className="text-muted-foreground text-xs first-letter:uppercase">
                  {detail}
                </span>
              </span>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

const STATUS_ACTIONS = {
  ARCHIVED: "archived",
  DRAFT: "unpublished",
  PUBLISHED: "saved",
} as const satisfies Record<Product["status"], string>;

const packsOf = (product: Product | undefined, locale: languageCode) => {
  const packs = new Map<string, Linked & { variants: string[] }>();
  for (const variant of product?.variants ?? []) {
    for (const pack of variant.bundles) {
      const text =
        pack.translations[locale] ?? Object.values(pack.translations)[0];
      const known = packs.get(pack.id) ?? {
        id: pack.id,
        name: text?.name ?? m.products_unnamed_pack(),
        slug: text?.slug ?? null,
        status: pack.status,
        variants: [],
      };
      known.variants.push(variantName(variant));
      packs.set(pack.id, known);
    }
  }
  return packs;
};

function InPacksCard({ product }: { product: Product }) {
  const { locale } = useLocales();
  const packs = [...packsOf(product, locale).values()];
  if (!packs.length) {
    return null;
  }
  const every = product.variants.length;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{m.products_in_packs()}</CardTitle>
        <CardDescription>{m.products_in_packs_hint()}</CardDescription>
        <CardAction className="text-muted-foreground text-sm tabular-nums">
          {packs.length}
        </CardAction>
      </CardHeader>
      <CardContent>
        <ul className="grid gap-1 text-sm">
          {packs.map((pack) => (
            <li
              className="odd:bg-muted/60 flex items-center justify-between gap-2 rounded-md px-2 py-1.5"
              key={pack.id}
            >
              <span className="grid min-w-0">
                {pack.slug ? (
                  <Link
                    className="truncate font-medium underline-offset-4 first-letter:uppercase hover:underline"
                    params={{ slug: pack.slug }}
                    to="/products/:slug"
                  >
                    {pack.name}
                  </Link>
                ) : (
                  <span className="truncate">{pack.name}</span>
                )}
                <span className="text-muted-foreground truncate text-xs">
                  {pack.variants.length === every && every > 1
                    ? m.products_every_variant()
                    : formatList(pack.variants)}
                </span>
              </span>
              {pack.status ? (
                <Badge className={STATUS_BADGE[pack.status]}>
                  {STATUS[pack.status]()}
                </Badge>
              ) : null}
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

export function ProductEditor({
  initialCategories,
  initialCollections,
  product,
  vatExempt,
}: {
  initialCategories: CategoryModel.listedCategory[];
  initialCollections: CollectionModel.collectionResult[];
  product?: Product;
  vatExempt: boolean | undefined;
}) {
  const navigate = useNavigate();
  const { draftOf, locale, withText } = useLocales();
  const { shown, setShown, showFirstError } = useShownLanguage();
  const fields = (current?: Product) =>
    fieldsOf(draftOf({ name: "", description: "" }, textsOf(current)), current);
  const [saved, setSaved] = useState(product);
  const [categories, setCategories] = useState(initialCategories);
  const [collections, setCollections] = useState(initialCollections);
  const [confirming, setConfirming] = useState(false);
  const [conflict, setConflict] = useState<PackConflict | null>(null);
  const [blank] = useState(() => fields());
  const [discards, setDiscards] = useState(0);
  const [locationId, setLocationId] = useState<string>();
  const confirmed = useRef(false);
  const formRef = useRef<HTMLFormElement>(null);

  const startingRate = (categoryId: string) =>
    categories.find(({ id }) => id === categoryId)?.defaultTaxRate;
  const packOf = (id: string) => packsOf(saved, locale).get(id);
  const refused = (
    problem: Parameters<typeof problemMessage>[0],
    status: Product["status"],
  ) => {
    if (isPackProblem(problem)) {
      setConflict(conflictOf(problem, packOf, STATUS_ACTIONS[status]));
      return;
    }
    toast.error(problemMessage(problem));
  };

  const form = useAppForm({
    defaultValues: saved ? fields(saved) : blank,
    validationLogic: validateOnSubmitThenChange,
    validators: {
      onDynamic: sentSchema,
    },
    onSubmitInvalid: showFirstError,
    onSubmit: async ({ value, formApi }) => {
      if (replacedStocks(saved, value.stock).length && !confirmed.current) {
        setConfirming(true);
        return;
      }
      confirmed.current = false;
      const changed = saved && patchOf(saved, value);
      const at = placedAt(locationId);
      const { data, error } =
        saved && changed
          ? await api
              .products({ id: saved.id })
              .patch(
                { ...changed, ...at },
                { headers: { "x-version": saved.version } },
              )
          : await api.products.post({
              ...postOf(value, startingRate(value.categoryId)),
              ...at,
            });

      if (error) {
        refused(error.value, value.status);
        return;
      }
      if (data.kind === "BUNDLE") {
        toast.error(m.products_singles_only());
        return;
      }

      const view = productView(data, locale);
      setSaved(view);
      formApi.reset(fields(view));
      toast.success(saved ? m.products_saved() : m.products_created());

      if (changed?.collections) {
        const list = await api.collections.get();
        if (list.error) {
          toastProblem(list.error.value);
        } else {
          setCollections(list.data);
        }
      }

      if (view.slug !== saved?.slug) {
        await navigate({
          to: "/products/:slug",
          params: { slug: view.slug },
          replace: true,
        });
      }
    },
  });
  useLatest(form, saved, product, (loaded) => {
    setSaved(loaded);
    form.reset(fields(loaded));
  });
  const productName = () =>
    form.getFieldValue("translations")[locale]?.name ?? "";
  const defaultText = (
    code: languageCode,
    key: keyof ProductModel.productTranslation,
  ) =>
    code === locale
      ? undefined
      : form.getFieldValue("translations")[locale]?.[key];
  const setText = (
    code: languageCode,
    key: keyof ProductModel.productTranslation,
    text: string,
  ) => {
    form.setFieldValue("translations", (texts) =>
      withText(texts, code, {
        name: "",
        description: "",
        ...texts[code],
        [key]: text,
      }),
    );
    if (code === locale && key === "name") {
      form.setFieldValue("stock", (stock) =>
        settle(
          stock,
          (
            categories.find(
              ({ id }) => id === form.getFieldValue("categoryId"),
            ) ?? saved?.category
          )?.attributes ?? [],
          text,
        ),
      );
    }
  };

  const attributesOf = useCallback(
    (categoryId: string) =>
      categories.find(({ id }) => id === categoryId)?.attributes ?? [],
    [categories],
  );
  const toForm = useCallback(
    async (
      { addPhotos, stock, translations, ...others }: Partial<ProductForm>,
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
      let texts: Translations | undefined;
      if (translations) {
        texts = { ...form.getFieldValue("translations") };
        for (const { locale: code, name, description } of translations) {
          texts[code] = { name, description };
        }
      }
      const filled = texts ? { ...rest, translations: texts } : rest;
      if (!stock) {
        return filled;
      }
      const draft = form.getFieldValue("stock");
      const linked = await Promise.all(
        linkedIds(stock).map(async (id) => {
          const known = draft.stocks.find((other) => other.id === id);
          if (known) {
            return known;
          }
          const { data, error } = await api.inventories({ id }).get();
          if (error) {
            throw new Error(
              `Inventory ${id}: ${error.value.detail ?? error.value.title}`,
            );
          }
          return linkedStock(data);
        }),
      );
      return {
        ...filled,
        stock: filledDraft(
          stock,
          draft,
          linked,
          attributesOf(filled.categoryId ?? form.getFieldValue("categoryId")),
          (texts ?? form.getFieldValue("translations"))[locale]?.name ?? "",
        ),
      };
    },
    [form, attributesOf, locale],
  );
  const recap = useCallback(
    () => ({
      perishable: form.getFieldValue("perishable"),
      images: form.getFieldValue("images").length,
      ...formRecap(
        form.getFieldValue("stock"),
        attributesOf(form.getFieldValue("categoryId")),
      ),
    }),
    [form, attributesOf],
  );
  const ask = useAsk();
  const rateFilled = useChatForm(form, productRateTool);
  const aiFilled = useChatForm(form, {
    ...productFormTool,
    toForm,
    recap,
  });

  return (
    <form
      {...submitOnce(form)}
      className="mx-auto grid w-full max-w-6xl items-start gap-6 @3xl/main:grid-cols-[minmax(0,1fr)_20rem]"
      noValidate
      ref={formRef}
    >
      {saved ? (
        <>
          <ProductHeader
            categoryName={
              categories.find(({ id }) => id === saved.categoryId)?.name ??
              saved.category.name
            }
            product={saved}
          />
          <ListingSummary product={saved} />
        </>
      ) : (
        <h1 className="text-2xl font-semibold tracking-tight @3xl/main:col-span-2">
          {m.products_new()}
        </h1>
      )}

      <div className="grid gap-6">
        <DetailsCard
          aiFilled={aiFilled.has("translations")}
          fields="translations"
          form={form}
          languageSwitch={
            <form.Subscribe selector={(state) => state.fieldMeta}>
              {(fieldMeta) => (
                <LanguageSwitch
                  fieldMeta={fieldMeta}
                  onChange={setShown}
                  value={shown}
                />
              )}
            </form.Subscribe>
          }
          noun="product"
          onText={setText}
          placeholder={defaultText}
          shown={shown}
        />

        <form.Field name="images">
          {(field) => (
            <ImagesCard
              description={m.products_images_order()}
              error={field.state.meta.errors[0]?.message}
              filled={aiFilled.has("images")}
              onChange={field.handleChange}
              value={field.state.value}
            />
          )}
        </form.Field>

        <form.Subscribe
          selector={(state) =>
            [
              state.values.categoryId,
              state.values.translations[locale]?.name ?? "",
              state.submissionAttempts,
              state.values.images,
            ] as const
          }
        >
          {([categoryId, name, attempts, images]) => {
            const category =
              categories.find(({ id }) => id === categoryId) ?? saved?.category;
            return (
              <form.Field
                name="stock"
                validators={{
                  onDynamic: ({ value }) =>
                    category && variantsProblem(category, value, saved),
                }}
              >
                {(field) => (
                  <VariantsCard
                    category={category}
                    filled={aiFilled.has("stock")}
                    images={images}
                    locationId={locationId}
                    onChange={field.handleChange}
                    onImages={(next) => form.setFieldValue("images", next)}
                    onLocation={setLocationId}
                    product={saved}
                    productName={name}
                    resetKey={`${saved?.version}:${discards}`}
                    showErrors={attempts > 0}
                    value={field.state.value}
                  />
                )}
              </form.Field>
            );
          }}
        </form.Subscribe>
      </div>

      <aside className="grid gap-6 @3xl/main:sticky @3xl/main:top-16">
        <form.Field name="status">
          {(field) => (
            <StatusCard
              filled={aiFilled.has("status")}
              onChange={field.handleChange}
              value={field.state.value}
            />
          )}
        </form.Field>

        <form.AppField
          listeners={{
            onChange: ({ value: categoryId }) => {
              const savedIds = new Map(
                stockDraftOf(saved).variants.map((row) => [
                  row.id,
                  row.attributeValueIds,
                ]),
              );
              const attributes =
                categories.find(({ id }) => id === categoryId)?.attributes ??
                [];
              form.setFieldValue("stock", (stock) => {
                const same = categoryId === saved?.categoryId;
                const reset = withPicks(stock, (row) =>
                  same ? (savedIds.get(row.id) ?? []) : [],
                );
                const picked = {
                  ...reset,
                  varyBy: initialShape(
                    attributes,
                    reset.variants.filter((row) => !row.deleted),
                    same,
                  ),
                };
                return picked.layout === "ATTRIBUTE" &&
                  !attributes.some(({ id }) => id === picked.attributeId)
                  ? switchLayout(
                      saved,
                      picked,
                      attributes,
                      productName(),
                      "VARIANT",
                    )
                  : settle(picked, attributes, productName());
              });
            },
          }}
          name="categoryId"
        >
          {(field) => (
            <CategoryCard
              categories={categories}
              filled={aiFilled.has("categoryId")}
              hint={categoryHint(saved, field.state.value)}
              onCategories={setCategories}
              onSelect={field.handleChange}
              onValues={(ids) =>
                form.setFieldValue("stock", (stock) =>
                  withPicks(stock, (row) =>
                    row.attributeValueIds.filter((id) => ids.has(id)),
                  ),
                )
              }
              savedId={saved?.categoryId ?? ""}
              value={field.state.value}
            />
          )}
        </form.AppField>

        <form.AppField name="taxRate">
          {(field) => (
            <form.Subscribe
              selector={({ values: { categoryId, translations } }) => ({
                categoryId,
                text: translations[locale],
              })}
            >
              {({ categoryId, text }) => {
                const category = categories.find(({ id }) => id === categoryId);
                return (
                  <VatCard
                    category={category}
                    filled={
                      aiFilled.has("taxRate") || rateFilled.has("taxRate")
                    }
                    onAsk={() =>
                      ask(
                        askRate(
                          "product",
                          text,
                          category &&
                            m.products_ask_rate_category({
                              category: category.name,
                            }),
                        ),
                      )
                    }
                    onChange={(rate) => field.handleChange(rate ?? undefined)}
                    unnamed={!text?.name.trim()}
                    value={
                      field.state.value ??
                      startingRate(categoryId) ??
                      DEFAULT_TAX_RATE
                    }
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
              value={field.state.value}
            />
          )}
        </form.Field>

        {saved ? <InPacksCard product={saved} /> : null}

        <form.Subscribe selector={(state) => state.values}>
          {(values) => <Readiness product={saved} values={values} />}
        </form.Subscribe>

        {saved ? (
          <DeleteProductCard
            onConflict={(problem) =>
              setConflict(conflictOf(problem, packOf, "deleted"))
            }
            product={saved}
          />
        ) : null}
      </aside>

      <PackConflictDialog
        conflict={conflict}
        onClose={() => setConflict(null)}
        subject={saved?.name ?? m.products_this()}
      />

      {saved ? (
        <ReplaceStockDialog
          onConfirm={() => {
            confirmed.current = true;
            setConfirming(false);
            formRef.current?.requestSubmit();
          }}
          onOpenChange={setConfirming}
          open={confirming}
          replaced={replacedText(saved, form.getFieldValue("stock"))}
        />
      ) : null}

      <form.Subscribe selector={(state) => state.isDefaultValue}>
        {(isDefault) =>
          saved && isDefault ? null : (
            <UnsavedBar
              creating={
                saved
                  ? undefined
                  : {
                      action: m.products_create(),
                      title: m.products_creating(),
                    }
              }
              onDiscard={
                isDefault
                  ? undefined
                  : () => {
                      form.reset();
                      setDiscards((n) => n + 1);
                    }
              }
            />
          )
        }
      </form.Subscribe>
    </form>
  );
}

function VariantsCard({
  category,
  filled,
  images,
  locationId,
  onChange,
  onImages,
  onLocation,
  product,
  productName,
  resetKey,
  showErrors,
  value,
}: Omit<ComponentProps<typeof ProductVariants>, "category"> & {
  category?: ComponentProps<typeof ProductVariants>["category"];
  filled: boolean;
  locationId: string | undefined;
  onLocation: (locationId: string) => void;
  resetKey: string;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center">
          {m.products_variants_stock()}
          <AiFilled when={filled} />
        </CardTitle>
        <CardDescription>{layoutText(value)}</CardDescription>
        <CardAction>
          <StockLayoutMenu
            category={category}
            onChange={onChange}
            product={product}
            productName={productName}
            value={value}
          />
        </CardAction>
      </CardHeader>
      <CardContent className="grid gap-4">
        {isUntracked(value) ? null : (
          <StockLocationField
            description={m.products_stock_location_hint()}
            label={m.products_stock_location()}
            onChange={onLocation}
            value={locationId}
          />
        )}
        {category ? (
          <ProductVariants
            category={category}
            images={images}
            key={`${resetKey}:${category.id}`}
            onChange={onChange}
            onImages={onImages}
            product={product}
            productName={productName}
            showErrors={showErrors}
            value={value}
          />
        ) : (
          <p className="text-muted-foreground text-sm">
            {m.products_category_first()}
          </p>
        )}
      </CardContent>
    </Card>
  );
}

function CategoryCard({
  categories,
  filled,
  hint,
  onCategories,
  onSelect,
  onValues,
  savedId,
  value,
}: Omit<ComponentProps<typeof CategoryActions>, "category"> & {
  categories: CategoryModel.listedCategory[];
  filled: boolean;
  hint: string;
  value: string;
}) {
  const selected = categories.find(({ id }) => id === value);
  return (
    <Card>
      <CardContent className="grid gap-3">
        <SelectField
          description={hint}
          items={categories.map(({ id, name }) => ({ label: name, value: id }))}
          label={
            <>
              {m.products_category()} <AiFilled when={filled} />
            </>
          }
          labelEnd={
            <CategoryActions
              category={selected}
              onCategories={onCategories}
              onSelect={onSelect}
              onValues={onValues}
              savedId={savedId}
            />
          }
          placeholder={m.categories_pick_placeholder()}
          required
        />
        {selected ? <CategoryAttributes category={selected} /> : null}
      </CardContent>
    </Card>
  );
}

export function CollectionsCard({
  collections,
  filled,
  onChange,
  onCollections,
  onDeleted,
  pack,
  value,
}: {
  collections: CollectionModel.collectionResult[];
  filled: boolean;
  onChange: (ids: string[]) => void;
  onCollections: Dispatch<SetStateAction<CollectionModel.collectionResult[]>>;
  onDeleted: (id: string) => void;
  pack?: boolean;
  value: string[];
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center">
          {m.collections_title()} <AiFilled when={filled} />
        </CardTitle>
        <CardDescription>{m.collections_title_hint()}</CardDescription>
        <CardAction>
          <CollectionDialog
            onSaved={(created) => {
              onCollections((list) => [...list, created]);
              onChange([...value, created.id]);
            }}
            trigger={
              <Button size="xs" type="button" variant="ghost">
                <PlusIcon data-icon="inline-start" />{" "}
                {m.collections_new_short()}{" "}
              </Button>
            }
          />
        </CardAction>
      </CardHeader>
      <CardContent>
        <ProductCollections
          collections={collections}
          onChange={onChange}
          onCollection={(updated) =>
            onCollections((list) =>
              list.map((c) => (c.id === updated.id ? updated : c)),
            )
          }
          onDeleted={(id) => {
            onCollections((list) => list.filter((c) => c.id !== id));
            onDeleted(id);
          }}
          pack={pack}
          value={value}
        />
      </CardContent>
    </Card>
  );
}

type Status = Product["status"];

export function PerishableCard({
  filled,
  onChange,
  value,
}: {
  filled: boolean;
  onChange: (perishable: boolean) => void;
  value: boolean;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center">
          {m.products_withdrawal()} <AiFilled when={filled} />
        </CardTitle>
      </CardHeader>
      <CardContent>
        <Field orientation="horizontal">
          <Checkbox
            checked={value}
            id="perishable"
            name="perishable"
            onCheckedChange={onChange}
          />
          <FieldContent>
            <FieldLabel htmlFor="perishable">
              {m.products_perishable()}
            </FieldLabel>
            <FieldDescription>{m.products_perishable_hint()}</FieldDescription>
          </FieldContent>
        </Field>
      </CardContent>
    </Card>
  );
}

export function StatusCard({
  filled,
  hint,
  onChange,
  value,
}: {
  filled: boolean;
  hint?: string;
  onChange: (status: Status) => void;
  value: Status;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center" id="status-label">
          {m.common_status()} <AiFilled when={filled} />
        </CardTitle>
        {hint ? <CardDescription>{hint}</CardDescription> : null}
      </CardHeader>
      <CardContent>
        <ToggleGroup
          aria-labelledby="status-label"
          className="w-full"
          onValueChange={([next]) => {
            const status = STATUSES.find((s) => s === next);
            if (status) {
              onChange(status);
            }
          }}
          orientation="vertical"
          spacing={1.5}
          value={[value]}
        >
          {STATUSES.map((status) => (
            <ToggleGroupItem
              className="data-pressed:ring-foreground ring-border h-auto flex-col items-start gap-0 rounded-lg! px-3 py-2 text-left whitespace-normal ring-1 data-pressed:bg-transparent data-pressed:ring-2"
              key={status}
              value={status}
            >
              <span className="font-medium">{STATUS[status]()}</span>
              <span className="text-muted-foreground text-xs font-normal">
                {STATUS_HINTS[status]()}
              </span>
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </CardContent>
    </Card>
  );
}

export function DeleteProductCard({
  onConflict,
  pack = false,
  product,
}: {
  onConflict?: (problem: PackProblem) => void;
  pack?: boolean;
  product: { id: string; name: string };
}) {
  const navigate = useNavigate();
  const action = pack ? m.packs_delete() : m.products_delete();
  const description = pack ? m.packs_delete_hint() : m.products_delete_hint();
  return (
    <Card className="ring-destructive/25">
      <CardHeader>
        <CardTitle>{action}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent>
        <ConfirmDelete
          action={action}
          description={description}
          name={product.name}
          onConfirm={async () => {
            const { error } = await api.products({ id: product.id }).delete();
            if (error) {
              if (onConflict && isPackProblem(error.value)) {
                onConflict(error.value);
                return;
              }
              toastProblem(error.value);
              return;
            }
            toast.success(pack ? m.packs_deleted() : m.products_deleted());
            await navigate({ to: "/products", replace: true });
          }}
          size="sm"
        />
      </CardContent>
    </Card>
  );
}

function ReplaceStockDialog({
  onConfirm,
  onOpenChange,
  open,
  replaced,
}: {
  onConfirm: () => void;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  replaced: string;
}) {
  return (
    <AlertDialog onOpenChange={onOpenChange} open={open}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{m.products_replace_title()}</AlertDialogTitle>
          <AlertDialogDescription>
            {m.products_replace_hint({ stocks: replaced })}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{m.common_keep_editing()}</AlertDialogCancel>
          <AlertDialogAction onClick={onConfirm}>
            {m.products_replace()}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
