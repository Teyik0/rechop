import { resolveText } from "@rechop/server/modules/locales/resolve";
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
import { Button } from "@rechop/ui/components/button";
import {
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@rechop/ui/components/field";
import {
  focusFirstError,
  SubmitButton,
  submitOnce,
  useAppForm,
} from "@rechop/ui/components/form";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@rechop/ui/components/sheet";
import { Skeleton } from "@rechop/ui/components/skeleton";
import {
  ToggleGroup,
  ToggleGroupItem,
} from "@rechop/ui/components/toggle-group";
import { standardSchema } from "@rechop/ui/lib/schema";
import { useQuery } from "@teyik0/furin/client";
import { Link, useNavigate } from "@teyik0/furin/link";
import { t } from "elysia";
import { ArrowUpRightIcon } from "lucide-react";
import type { ReactNode, RefObject } from "react";
import { createContext, use, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { toast } from "sonner";

import { problemLines } from "../../../../components/toaster";
import { api } from "../../../../lib/api";
import { formatCount, label, typedName } from "../../../../lib/format";
import { useLocales } from "../../../../lib/locales";
import { formatPrices, usePriceLists } from "../../../../lib/prices";
import { packView } from "./pack-draft";
import { PriceHeads, PriceInputs } from "./price-inputs";
import type { Product } from "./product-view";
import { productView } from "./product-view";
import type { ProductsQuery } from "./products-query";
import { STATUSES, useProductsQuery } from "./products-query";
import { stockDraft, stockDraftOf, StockInput, stockOperations } from "./stock";
import { StockLocationField } from "./stock-location";

const quickEditBody = t.Object({
  ...ProductModel.productTranslation.properties,
  ...t.Required(t.Pick(ProductModel.patchBody, ["status"])).properties,
  stock: stockDraft,
});

function useQuickEdit(query: ProductsQuery) {
  const navigate = useNavigate();
  const [id, setId] = useState(query.edit);
  if (query.edit && query.edit !== id) {
    setId(query.edit);
  }
  const [pending, setPending] = useState<() => void>();
  const dirty = useRef<boolean>(false);
  const guard = (action: () => void) =>
    dirty.current ? setPending(() => action) : action();
  const setOpen = (open: boolean) =>
    navigate({
      to: "/products",
      search: { ...query, edit: open ? id : undefined },
    });
  return {
    dirty,
    edit: (next: string) =>
      query.edit === next
        ? undefined
        : guard(() =>
            navigate({ to: "/products", search: { ...query, edit: next } }),
          ),
    guard,
    id,
    open: Boolean(query.edit),
    pending,
    setOpen,
    setPending,
  };
}

const QuickEditContext = createContext<ReturnType<typeof useQuickEdit> | null>(
  null,
);

export function QuickEditProvider({ children }: { children: ReactNode }) {
  const [query] = useProductsQuery();
  const quickEdit = useQuickEdit(query);
  return (
    <QuickEditContext value={quickEdit}>
      {children}
      <ProductQuickEdit {...quickEdit} />
    </QuickEditContext>
  );
}

export function useQuickEditContext() {
  const context = use(QuickEditContext);
  if (!context) {
    throw new Error(
      "useQuickEditContext must be used within QuickEditProvider",
    );
  }
  return context;
}

function ProductQuickEdit({
  dirty,
  guard,
  id,
  open,
  pending,
  setOpen,
  setPending,
}: ReturnType<typeof useQuickEdit>) {
  return (
    <>
      <Sheet
        disablePointerDismissal
        modal={false}
        onOpenChange={(next) =>
          next ? setOpen(true) : guard(() => setOpen(false))
        }
        open={open}
      >
        <SheetContent
          className="gap-0 rounded-xl border data-[side=right]:inset-y-2 data-[side=right]:right-2 data-[side=right]:h-auto data-[side=right]:w-[calc(100%-1rem)] data-[side=right]:sm:max-w-md"
          overlay={false}
        >
          {id ? (
            <Loaded
              dirty={dirty}
              id={id}
              key={id}
              onDone={() => setOpen(false)}
            />
          ) : null}
        </SheetContent>
      </Sheet>
      <AlertDialog
        onOpenChange={(next) => (next ? null : setPending(undefined))}
        open={pending !== undefined}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Discard unsaved changes?</AlertDialogTitle>
            <AlertDialogDescription>
              Your edits to this product will be lost.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep Editing</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                dirty.current = false;
                pending?.();
                setPending(undefined);
              }}
              variant="destructive"
            >
              Discard Changes
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function Loaded({
  dirty,
  id,
  onDone,
}: {
  dirty: RefObject<boolean>;
  id: string;
  onDone: () => void;
}) {
  const { locale } = useLocales();
  const { data, error } = useQuery(
    api.products({ id }).get.live({ query: { locale } }),
  );
  const live = data?.kind === "SINGLE" ? productView(data, locale) : undefined;
  const [held, setHeld] = useState(live);
  if (live && live.version !== held?.version && !(held && dirty.current)) {
    setHeld(live);
  }
  if (error) {
    return (
      <SheetHeader>
        <SheetTitle>Couldn’t load this product</SheetTitle>
        <SheetDescription>
          {error.value.detail ?? error.value.title}
        </SheetDescription>
      </SheetHeader>
    );
  }
  if (data?.kind === "BUNDLE") {
    return <PackPeek locale={locale} pack={data} />;
  }
  if (!held) {
    return (
      <div aria-busy="true" className="flex flex-col gap-4 p-4">
        <SheetTitle className="sr-only">Loading product</SheetTitle>
        <Skeleton className="h-32 rounded-lg" />
        <Skeleton className="h-9" />
        <Skeleton className="h-24" />
      </div>
    );
  }

  return (
    <QuickEditForm
      dirty={dirty}
      key={`${held.id}:${held.version}`}
      onDone={onDone}
      product={held}
      stale={live !== undefined && live.version !== held.version}
    />
  );
}

export const variantName = (variant: Product["variants"][number]) =>
  variant.attributeValues.map((v) => v.value).join(" · ") ||
  variant.sku ||
  "Default";

const fieldsOf = (product: Product) => ({
  name: product.name,
  description: product.description,
  status: product.status,
  stock: stockDraftOf(product),
});

function QuickEditForm({
  dirty,
  onDone,
  product,
  stale,
}: {
  dirty: RefObject<boolean>;
  onDone: () => void;
  product: Product;
  stale: boolean;
}) {
  const { locale } = useLocales();
  const lists = usePriceLists();
  const [locationId, setLocationId] = useState<string>();
  const [failure, setFailure] = useState<{ message: string }[]>([]);
  const failureRef = useRef<HTMLDivElement>(null);
  const form = useAppForm({
    defaultValues: fieldsOf(product),
    validators: { onSubmit: standardSchema(quickEditBody) },
    onSubmitInvalid: (props) => {
      setFailure([
        {
          message: "Fix the highlighted fields.",
        },
      ]);
      focusFirstError(props);
    },
    listeners: {
      onChange: ({ formApi }) => {
        dirty.current = !formApi.state.isDefaultValue;
      },
    },
    onSubmit: async ({ value }) => {
      setFailure([]);
      const name = value.name === product.name ? undefined : value.name;
      const description =
        value.description === product.description
          ? undefined
          : value.description;
      const { error } = await api.products({ id: product.id }).patch(
        {
          translations: {
            update:
              (name ?? description) === undefined
                ? []
                : [{ locale, name, description }],
          },
          status: value.status,
          ...stockOperations(product, value.stock),
          ...(locationId && { locationId }),
        },
        { headers: { "x-version": product.version } },
      );
      if (error) {
        flushSync(() =>
          setFailure(problemLines(error.value).map((message) => ({ message }))),
        );
        failureRef.current?.scrollIntoView({ block: "nearest" });
        return;
      }
      toast.success(`${value.name} updated.`);
      dirty.current = false;
      onDone();
    },
  });

  useEffect(
    () => () => {
      dirty.current = false;
    },
    [dirty],
  );
  const [thumbnail] = product.images;
  const draft = stockDraftOf(product);
  const perVariant = draft.layout === "VARIANT";
  const stockIndexOf = (variant: number) =>
    draft.stocks.findIndex(
      ({ key }) => key === draft.variants[variant]?.links[0]?.stock,
    );

  return (
    <form
      {...submitOnce(form)}
      className="flex min-h-0 flex-1 flex-col"
      noValidate
    >
      <SheetHeader className="border-b pr-12">
        <SheetDescription className="truncate font-mono text-xs">
          /products/{product.slug}
        </SheetDescription>
        <SheetTitle className="sr-only">Edit {product.name}</SheetTitle>
      </SheetHeader>

      <div className="flex flex-1 flex-col gap-6 overflow-y-auto overscroll-contain p-4 motion-safe:scroll-smooth">
        <FieldGroup>
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
            {thumbnail ? (
              <img
                alt=""
                className="bg-muted size-28 shrink-0 rounded-lg object-contain"
                height={112}
                src={thumbnail.urlMedium}
                width={112}
              />
            ) : null}
            <div className="flex min-w-0 flex-1 flex-col gap-3">
              <form.AppField name="name">
                {(field) => (
                  <field.TextField
                    autoComplete="off"
                    label="Name"
                    onChange={(e) =>
                      field.handleChange(typedName(e.target.value))
                    }
                    spellCheck={false}
                  />
                )}
              </form.AppField>
              <form.Field name="status">
                {(field) => (
                  <Field>
                    <FieldLabel>Status</FieldLabel>
                    <ToggleGroup
                      className="bg-muted w-full rounded-lg p-0.5"
                      onValueChange={([next]) => {
                        const status = STATUSES.find((s) => s === next);
                        if (status) {
                          field.handleChange(status);
                        }
                      }}
                      size="sm"
                      spacing={0}
                      value={[field.state.value]}
                    >
                      {STATUSES.map((status) => (
                        <ToggleGroupItem
                          className="data-pressed:bg-background flex-1 rounded-md! data-pressed:shadow-sm"
                          key={status}
                          value={status}
                        >
                          {label(status)}
                        </ToggleGroupItem>
                      ))}
                    </ToggleGroup>
                  </Field>
                )}
              </form.Field>
            </div>
          </div>
          <form.AppField name="description">
            {(field) => (
              <field.TextareaField className="min-h-24" label="Description" />
            )}
          </form.AppField>
        </FieldGroup>

        {draft.stocks.some(({ owned }) => owned) ? (
          <StockLocationField
            description="Quantities are totals over your locations: what you add or take off applies to this one."
            label="Stock Location"
            onChange={setLocationId}
            value={locationId}
          />
        ) : null}

        {perVariant || !draft.stocks.some(({ owned }) => owned) ? null : (
          <FieldSet className="gap-2">
            <FieldLegend variant="label">Stocks</FieldLegend>
            {draft.stocks.map((stock, i) =>
              stock.owned ? (
                <form.Field
                  key={stock.key}
                  name={`stock.stocks[${i}].quantity`}
                >
                  {(field) => (
                    <div className="grid grid-cols-[1fr_10rem] items-center gap-2">
                      <label
                        className="truncate text-sm first-letter:uppercase"
                        htmlFor={field.name}
                      >
                        {stock.name}
                      </label>
                      <StockInput
                        aria-invalid={!field.state.meta.isValid}
                        dimension={stock.dimension}
                        id={field.name}
                        label={`${stock.name} in stock`}
                        name={field.name}
                        onChange={field.handleChange}
                        value={field.state.value}
                      />
                    </div>
                  )}
                </form.Field>
              ) : null,
            )}
          </FieldSet>
        )}

        <FieldSet className="gap-2">
          <FieldLegend variant="label">Variants</FieldLegend>
          <div className="text-muted-foreground grid grid-cols-[1fr_max-content_6.5rem] gap-2 text-xs [&>span]:flex">
            <span>Variant</span>
            <PriceHeads lists={lists} />
            <span>{perVariant ? "Stock" : "Available"}</span>
          </div>
          {product.variants.map((variant, i) => (
            <div
              className="grid grid-cols-[1fr_max-content_6.5rem] items-center gap-2"
              key={variant.id}
            >
              <span className="truncate text-sm">{variantName(variant)}</span>
              <form.Field name={`stock.variants[${i}].prices`}>
                {(field) => (
                  <PriceInputs
                    invalid={!field.state.meta.isValid}
                    lists={lists}
                    name={variantName(variant)}
                    onChange={field.handleChange}
                    path={`stock.variants[${i}]`}
                    value={field.state.value}
                  />
                )}
              </form.Field>
              {perVariant ? (
                <form.Field name={`stock.stocks[${stockIndexOf(i)}].quantity`}>
                  {(field) => (
                    <StockInput
                      aria-invalid={!field.state.meta.isValid}
                      dimension="COUNT"
                      id={field.name}
                      label={`${variantName(variant)} stock`}
                      name={field.name}
                      onChange={field.handleChange}
                      value={field.state.value}
                    />
                  )}
                </form.Field>
              ) : (
                <span className="text-muted-foreground text-right text-sm tabular-nums">
                  {variant.available === null
                    ? "Not tracked"
                    : formatCount(variant.available)}
                </span>
              )}
            </div>
          ))}
        </FieldSet>
        <p
          aria-live="polite"
          className="bg-warning/10 text-warning rounded-lg px-3 py-2 text-sm text-pretty empty:hidden"
        >
          {stale
            ? "Someone else saved this product while you edited it: saving will be refused. Close and reopen it to load their version."
            : null}
        </p>
        <FieldError aria-live="polite" errors={failure} ref={failureRef} />
      </div>

      <SheetFooter className="flex-row justify-end border-t">
        <Button
          nativeButton={false}
          render={<Link params={{ slug: product.slug }} to="/products/:slug" />}
          variant="outline"
        >
          <ArrowUpRightIcon data-icon="inline-start" />
          Open Product
        </Button>
        <SubmitButton>Save Changes</SubmitButton>
      </SheetFooter>
    </form>
  );
}

function PackPeek({
  locale,
  pack,
}: {
  locale: Parameters<typeof packView>[1];
  pack: ProductModel.bundleResult;
}) {
  const view = packView(pack, locale);
  const lists = usePriceLists();
  return (
    <>
      <SheetHeader>
        <SheetTitle className="first-letter:uppercase">{view.name}</SheetTitle>
        <SheetDescription>
          A pack: change its contents, prices and texts in the pack editor.
        </SheetDescription>
      </SheetHeader>
      <div className="flex flex-1 flex-col gap-4 overflow-y-auto overscroll-contain px-4 pb-4">
        {view.variants.map((variant) => (
          <section className="grid gap-1.5 text-sm" key={variant.id}>
            <h3 className="flex justify-between font-medium first-letter:uppercase">
              <span>{resolveText(variant.names, locale) || "variant"}</span>
              <span className="tabular-nums">
                {formatPrices(variant.prices, lists).join(" · ") || "—"}
              </span>
            </h3>
            <ul className="text-muted-foreground grid gap-0.5">
              {variant.slots.map((slot) => (
                <li key={slot.id}>
                  {slot.quantity} ×{" "}
                  {slot.options
                    .map((option) => {
                      if ("variantId" in option) {
                        return resolveText(option.productName, locale);
                      }
                      return "inventoryId" in option
                        ? option.inventoryName
                        : resolveText(option.collectionName, locale);
                    })
                    .join(" or ")}
                </li>
              ))}
            </ul>
            <p className="text-xs">
              {variant.choice || variant.available === null
                ? label(variant.stockState)
                : `${formatCount(variant.available)} available`}
            </p>
          </section>
        ))}
        <Button
          nativeButton={false}
          render={<Link params={{ slug: view.slug }} to="/products/:slug" />}
        >
          Open the Pack Editor
          <ArrowUpRightIcon data-icon="inline-end" />
        </Button>
      </div>
    </>
  );
}
