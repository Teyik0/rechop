import type { languageCode } from "@spice-world/server/modules/locales/model";
import { resolveText } from "@spice-world/server/modules/locales/resolve";
import * as ProductModel from "@spice-world/server/modules/products/model";
import { Badge } from "@spice-world/ui/components/badge";
import { Button } from "@spice-world/ui/components/button";
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from "@spice-world/ui/components/combobox";
import {
  Field,
  FieldError,
  FieldLabel,
} from "@spice-world/ui/components/field";
import { Input } from "@spice-world/ui/components/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@spice-world/ui/components/table";
import { Link } from "@teyik0/furin/link";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  LayersIcon,
  MinusIcon,
  PackageIcon,
  PlusIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { useRef, useState } from "react";

import { toastProblem } from "../../../../components/toaster";
import { api } from "../../../../lib/api";
import { formatCount, formatPrice, label } from "../../../../lib/format";
import { useLocales } from "../../../../lib/locales";
import type {
  FoundComponents,
  OptionDraft,
  Pack,
  SlotDraft,
  VariantDraft,
} from "./pack-draft";
import {
  apartValue,
  foundOption,
  isChoice,
  newVariant,
  targetKey,
} from "./pack-draft";
import { PriceInput } from "./product-variants";

const LIST = new Intl.ListFormat("en");

const STOCK_TONE = {
  in: ["text-muted-foreground", "In stock"],
  low: ["text-warning", "Low stock"],
  out: ["text-destructive", "Out of stock"],
} as const;

type Found =
  | ({ kind: "variant" } & FoundComponents["variants"][number])
  | ({ kind: "stock" } & FoundComponents["stocks"][number])
  | ({ kind: "collection" } & FoundComponents["collections"][number]);

const FOUND = {
  variant: (
    found: Extract<Found, { kind: "variant" }>,
    locale: languageCode,
  ) => ({
    key: targetKey({ variantId: found.variantId }),
    name: resolveText(found.productName, locale),
    label: found.label && resolveText(found.label, locale),
    detail:
      [found.sku, found.productStatus === "DRAFT" ? "Draft" : null]
        .filter(Boolean)
        .join(" · ") || "Variant",
    end: `${formatPrice(found.price)} · ${found.available === null ? "untracked" : formatCount(found.available)}`,
  }),
  stock: (found: Extract<Found, { kind: "stock" }>, locale: languageCode) => ({
    key: targetKey({ inventoryId: found.inventoryId }),
    name: found.name,
    label: null,
    detail: `Stock · ${found.owner ? resolveText(found.owner, locale) : "Shared"}`,
    end: formatCount(found.available),
  }),
  collection: (
    found: Extract<Found, { kind: "collection" }>,
    locale: languageCode,
  ) => ({
    key: targetKey({ collectionId: found.collectionId }),
    name: resolveText(found.name, locale),
    label: null,
    detail: "Collection: the customer picks",
    end: null,
  }),
};

interface Shown {
  detail: string;
  end: string | null;
  key: string;
  label: string | null;
  name: string;
}

const shownOf = (found: Found, locale: languageCode): Shown =>
  (FOUND[found.kind] as (one: Found, code: languageCode) => Shown)(
    found,
    locale,
  );

const SEARCH_EMPTY = {
  searching: "Searching…",
  failed: "Search failed. Edit the text to retry.",
  done: "Nothing matches.",
};

function ComponentPicker({
  collections = true,
  label: text,
  onPick,
  taken,
}: {
  collections?: boolean;
  label: string;
  onPick: (option: OptionDraft) => void;
  taken: Set<string>;
}) {
  const { locale } = useLocales();
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<{
    q: string;
    items: Found[];
    status: keyof typeof SEARCH_EMPTY;
  }>({ q: "", items: [], status: "done" });
  const request = useRef(0);
  const search = async (next: string) => {
    setQuery(next);
    request.current += 1;
    const id = request.current;
    const q = next.trim();
    if (!q) {
      setFound({ q: "", items: [], status: "done" });
      return;
    }
    setFound({ q: next, items: [], status: "searching" });
    const { data, error } = await api.products.components.get({
      query: { q },
    });
    if (id !== request.current) {
      return;
    }
    if (error) {
      toastProblem(error.value);
      setFound((current) => ({ ...current, status: "failed" }));
      return;
    }
    setFound({
      q: next,
      status: "done",
      items: [
        ...data.variants.map((one) => ({ kind: "variant" as const, ...one })),
        ...data.stocks.map((one) => ({ kind: "stock" as const, ...one })),
        ...(collections
          ? data.collections.map((one) => ({
              kind: "collection" as const,
              ...one,
            }))
          : []),
      ],
    });
  };
  const items = found.items.filter(
    (item) => !taken.has(shownOf(item, locale).key),
  );
  const name = (item: Found) => shownOf(item, locale).name;
  return (
    <Combobox
      filter={null}
      inputValue={query}
      items={found.q === query ? items : []}
      itemToStringLabel={name}
      onInputValueChange={search}
      onValueChange={(item: Found | null) => {
        if (item) {
          onPick(foundOption(item, locale));
          setQuery("");
          setFound({ q: "", items: [], status: "done" });
        }
      }}
      value={null}
    >
      <ComboboxInput
        aria-label={text}
        placeholder={
          collections
            ? "Search variants, SKUs, stocks, collections…"
            : "Search variants, SKUs, stocks…"
        }
      />
      <ComboboxContent>
        <ComboboxEmpty>
          {query.trim() ? SEARCH_EMPTY[found.status] : "Type a name or SKU."}
        </ComboboxEmpty>
        <ComboboxList>
          {(item: Found) => {
            const shown = shownOf(item, locale);
            return (
              <ComboboxItem key={shown.key} value={item}>
                <span className="grid min-w-0 flex-1">
                  <span className="truncate first-letter:uppercase">
                    {shown.name}
                    {shown.label ? (
                      <span className="text-muted-foreground">
                        {" "}
                        · {shown.label}
                      </span>
                    ) : null}
                  </span>
                  <span className="text-muted-foreground truncate text-xs">
                    {shown.detail}
                  </span>
                </span>
                <span className="text-muted-foreground shrink-0 text-xs tabular-nums">
                  {shown.end}
                </span>
              </ComboboxItem>
            );
          }}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}

function OptionIcon({ option }: { option: OptionDraft }) {
  const Icon = option.kind === "collection" ? LayersIcon : PackageIcon;
  if (option.product?.image) {
    return (
      <img
        alt=""
        className="size-9 shrink-0 rounded-md border object-cover"
        height={36}
        src={option.product.image}
        width={36}
      />
    );
  }
  return option.kind === "variant" ? (
    <span
      aria-hidden="true"
      className="bg-muted text-muted-foreground grid size-9 shrink-0 place-items-center rounded-md text-sm font-medium uppercase"
    >
      {option.name.slice(0, 1)}
    </span>
  ) : (
    <span
      aria-hidden="true"
      className="bg-muted text-muted-foreground grid size-9 shrink-0 place-items-center rounded-md"
    >
      <Icon className="size-4" />
    </span>
  );
}

function OptionName({ option }: { option: OptionDraft }) {
  return (
    <span className="grid min-w-0">
      <span className="flex min-w-0 flex-wrap items-center gap-1.5">
        {option.product ? (
          <Link
            className="truncate font-medium underline-offset-4 first-letter:uppercase hover:underline"
            params={{ slug: option.product.slug }}
            to="/products/:slug"
          >
            {option.name}
          </Link>
        ) : (
          <span className="truncate font-medium first-letter:uppercase">
            {option.name}
          </span>
        )}
        {option.kind === "stock" ? (
          <Badge variant="secondary">Stock</Badge>
        ) : null}
        {option.kind === "collection" ? (
          <Badge variant="secondary">Collection</Badge>
        ) : null}
        {option.product && option.product.status !== "PUBLISHED" ? (
          <Badge className="bg-warning/10 text-warning dark:bg-warning/20">
            {label(option.product.status)}
          </Badge>
        ) : null}
      </span>
      {option.detail ? (
        <span className="text-muted-foreground truncate text-xs">
          {option.detail}
        </span>
      ) : null}
    </span>
  );
}

function StockCell({ options }: { options: OptionDraft[] }) {
  const states = options.map(({ stockState }) => stockState);
  if (states.includes(null)) {
    return <span className="text-muted-foreground">Depends on the pick</span>;
  }
  let state = states[0] ?? "in";
  if (states.length > 1) {
    state = states.every((one) => one === "out") ? "out" : "in";
    if (state === "in" && states.some((one) => one !== "in")) {
      state = "low";
    }
  }
  const [tone, text] = STOCK_TONE[state];
  return <span className={tone}>{text}</span>;
}

function Stepper({
  label: text,
  onChange,
  value,
}: {
  label: string;
  onChange: (quantity: number) => void;
  value: number;
}) {
  return (
    <div
      aria-label={text}
      className="inline-flex items-center rounded-md border"
      role="group"
    >
      <Button
        aria-label={`Fewer ${text}`}
        disabled={value <= 1}
        onClick={() => onChange(value - 1)}
        size="icon-sm"
        type="button"
        variant="ghost"
      >
        <MinusIcon />
      </Button>
      <span className="min-w-7 text-center text-sm tabular-nums">{value}</span>
      <Button
        aria-label={`More ${text}`}
        disabled={value >= ProductModel.MAX_SLOT_QUANTITY}
        onClick={() => onChange(value + 1)}
        size="icon-sm"
        type="button"
        variant="ghost"
      >
        <PlusIcon />
      </Button>
    </div>
  );
}

const slotPrice = ({ options, quantity }: SlotDraft) => {
  const prices = options.flatMap(({ price }) => (price === null ? [] : price));
  return prices.length === options.length && prices.length
    ? Math.min(...prices) * quantity
    : null;
};

const swappable = ({ id, slots }: VariantDraft, above: number) => {
  const [upper, lower] = [slots[above], slots[above + 1]];
  return Boolean(upper && lower && (!id || (upper.id && lower.id)));
};

function SlotRow({
  index,
  moves,
  onChange,
  onMove,
  onRemove,
  slot,
}: {
  index: number;
  moves: { down: boolean; up: boolean };
  onChange: (slot: SlotDraft) => void;
  onMove: (by: -1 | 1) => void;
  onRemove: () => void;
  slot: SlotDraft;
}) {
  const choice = isChoice(slot);
  const [adding, setAdding] = useState(false);
  const [first] = slot.options;
  const name = choice ? `slot ${index + 1}` : (first?.name ?? "item");
  const apart = slotPrice(slot);
  const setOption = (key: string, patch: Partial<OptionDraft>) =>
    onChange({
      ...slot,
      options: slot.options.map((option) =>
        option.key === key ? { ...option, ...patch } : option,
      ),
    });
  return (
    <TableRow className="align-top">
      <TableCell className="min-w-72 py-3 whitespace-normal">
        {choice ? (
          <div className="grid gap-2">
            <span className="text-muted-foreground text-xs font-medium">
              Customer picks {slot.quantity === 1 ? "one" : slot.quantity} of
            </span>
            <ul className="grid gap-2">
              {slot.options.map((option) => (
                <li className="flex items-center gap-2.5" key={option.key}>
                  <OptionIcon option={option} />
                  <OptionName option={option} />
                  <div className="ml-auto flex shrink-0 items-center gap-1">
                    <Field className="w-24 gap-0">
                      <FieldLabel className="sr-only" htmlFor={option.key}>
                        Extra charge for {option.name}
                      </FieldLabel>
                      <PriceInput
                        className="h-7 text-xs"
                        id={option.key}
                        onChange={(cents) =>
                          setOption(option.key, {
                            priceDelta: Number.isNaN(cents) ? 0 : cents,
                          })
                        }
                        placeholder="+0.00"
                        value={option.priceDelta}
                      />
                    </Field>
                    <Button
                      aria-label={`Remove ${option.name} from ${name}`}
                      disabled={slot.options.length === 1}
                      onClick={() =>
                        onChange({
                          ...slot,
                          options: slot.options.filter(
                            ({ key }) => key !== option.key,
                          ),
                        })
                      }
                      size="icon-xs"
                      type="button"
                      variant="ghost"
                    >
                      <XIcon />
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {!choice && first ? (
          <div className="flex items-center gap-2.5">
            <OptionIcon option={first} />
            <OptionName option={first} />
            <Field className="ml-auto w-24 shrink-0 gap-0">
              <FieldLabel className="sr-only" htmlFor={first.key}>
                Extra charge for {first.name}
              </FieldLabel>
              <PriceInput
                className="h-7 text-xs"
                id={first.key}
                onChange={(cents) =>
                  setOption(first.key, {
                    priceDelta: Number.isNaN(cents) ? 0 : cents,
                  })
                }
                placeholder="+0.00"
                value={first.priceDelta}
              />
            </Field>
          </div>
        ) : null}
        {slot.options.length < ProductModel.MAX_SLOT_OPTIONS &&
        (choice || adding) ? (
          <div className="mt-2 max-w-80">
            <ComponentPicker
              label={`Add a choice to ${name}`}
              onPick={(option) => {
                setAdding(false);
                onChange({ ...slot, options: [...slot.options, option] });
              }}
              taken={
                new Set(slot.options.map(({ target }) => targetKey(target)))
              }
            />
          </div>
        ) : null}
        {choice || adding ? null : (
          <Button
            className="text-muted-foreground mt-1 -ml-2"
            onClick={() => setAdding(true)}
            size="xs"
            type="button"
            variant="ghost"
          >
            <PlusIcon data-icon="inline-start" />
            Let the customer choose
          </Button>
        )}
      </TableCell>
      <TableCell className="py-3">
        <Stepper
          label={`${name} per pack`}
          onChange={(quantity) => onChange({ ...slot, quantity })}
          value={slot.quantity}
        />
      </TableCell>
      <TableCell className="py-4 text-right tabular-nums">
        {apart === null ? (
          <span className="text-muted-foreground">—</span>
        ) : (
          formatPrice(apart)
        )}
      </TableCell>
      <TableCell className="py-4 text-right text-sm">
        <StockCell options={slot.options} />
      </TableCell>
      <TableCell className="py-2.5 pr-3">
        <div className="flex justify-end gap-0.5">
          <Button
            aria-label={`Move ${name} up`}
            disabled={!moves.up}
            onClick={() => onMove(-1)}
            size="icon-sm"
            type="button"
            variant="ghost"
          >
            <ArrowUpIcon />
          </Button>
          <Button
            aria-label={`Move ${name} down`}
            disabled={!moves.down}
            onClick={() => onMove(1)}
            size="icon-sm"
            type="button"
            variant="ghost"
          >
            <ArrowDownIcon />
          </Button>
          <Button
            aria-label={`Remove ${name}`}
            onClick={onRemove}
            size="icon-sm"
            type="button"
            variant="ghost"
          >
            <Trash2Icon />
          </Button>
        </div>
      </TableCell>
    </TableRow>
  );
}

function Summary({ variant }: { variant: VariantDraft }) {
  const value = apartValue(variant);
  const saving =
    value !== null && Number.isInteger(variant.price)
      ? value - variant.price
      : null;
  const stats = [
    ["Bought apart", value === null ? "—" : formatPrice(value), ""],
    [
      "Pack price",
      Number.isInteger(variant.price) ? formatPrice(variant.price) : "—",
      "",
    ],
    [
      "Customer saves",
      saving === null
        ? "—"
        : `${formatPrice(saving)}${value ? ` · ${Math.round((saving / value) * 1000) / 10} %` : ""}`,
      saving !== null && saving > 0 ? "text-success" : "text-warning",
    ],
  ] as const;
  return (
    <dl className="ring-foreground/10 grid grid-cols-3 gap-px overflow-hidden rounded-lg ring-1">
      {stats.map(([term, text, tone]) => (
        <div className="bg-card grid gap-0.5 px-4 py-3" key={term}>
          <dt className="text-muted-foreground text-xs">{term}</dt>
          <dd className={`text-base font-semibold tabular-nums ${tone}`}>
            {text}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function AssembleNote({
  saved,
  variant,
}: {
  saved?: Pack["variants"][number];
  variant: VariantDraft;
}) {
  const limiting = variant.slots
    .flatMap(({ options }) => options)
    .filter(({ stockState }) => stockState === "out" || stockState === "low");
  const names = LIST.format(
    limiting.map(({ name, detail }) => (detail ? `${name} (${detail})` : name)),
  );
  let text =
    "Selling a pack reserves each item, so single sales and packs share the same stock.";
  let lead = "Its stock follows its contents.";
  let tone = "bg-muted/60";
  if (variant.slots.some(isChoice)) {
    lead = "Its stock depends on the customer’s picks.";
  } else if (saved?.available !== null && saved?.available !== undefined) {
    lead = `${formatCount(saved.available)} can be assembled now.`;
  }
  if (saved?.stockState === "out") {
    lead = "Out of stock: it can’t be assembled now.";
    tone = "bg-destructive/10 text-destructive";
  } else if (saved?.stockState === "low") {
    tone = "bg-warning/10";
  }
  if (limiting.length) {
    text = `${names} ${limiting.length === 1 ? "limits" : "limit"} it. ${text}`;
  }
  return (
    <p className={`rounded-lg px-3 py-2.5 text-sm ${tone}`} role="status">
      <span className="font-medium">{lead}</span> {text}
    </p>
  );
}

function VariantFields({
  errorOf,
  fieldOf,
  onChange,
  shown,
  variant,
}: {
  errorOf: (field: string) => string | undefined;
  fieldOf: (field: string) => string;
  onChange: (patch: Partial<VariantDraft>) => void;
  shown: languageCode;
  variant: VariantDraft;
}) {
  const { locale } = useLocales();
  const nameError = errorOf(`name.${shown}`);
  return (
    <div className="grid gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
      <Field data-invalid={Boolean(nameError)}>
        <FieldLabel htmlFor={`${variant.key}-name`}>
          Variant name ({shown.toUpperCase()})
        </FieldLabel>
        <Input
          aria-invalid={Boolean(nameError)}
          autoComplete="off"
          id={`${variant.key}-name`}
          lang={shown}
          name={fieldOf(`name.${shown}`)}
          onChange={(e) =>
            onChange({
              names: {
                ...variant.names,
                [shown]: e.target.value.toLowerCase(),
              },
            })
          }
          placeholder={
            shown === locale ? "e.g. small box" : variant.names[locale]
          }
          spellCheck={false}
          value={variant.names[shown] ?? ""}
        />
        <FieldError>{nameError}</FieldError>
      </Field>
      <Field data-invalid={Boolean(errorOf("price"))}>
        <FieldLabel htmlFor={`${variant.key}-price`}>Pack price (€)</FieldLabel>
        <PriceInput
          aria-invalid={Boolean(errorOf("price"))}
          id={`${variant.key}-price`}
          name={fieldOf("price")}
          onChange={(price) => onChange({ price })}
          value={variant.price}
        />
        <FieldError>{errorOf("price")}</FieldError>
      </Field>
      <Field data-invalid={Boolean(errorOf("sku"))}>
        <FieldLabel htmlFor={`${variant.key}-sku`}>SKU</FieldLabel>
        <Input
          aria-invalid={Boolean(errorOf("sku"))}
          autoComplete="off"
          id={`${variant.key}-sku`}
          name={fieldOf("sku")}
          onChange={(e) => onChange({ sku: e.target.value })}
          placeholder="Optional"
          spellCheck={false}
          value={variant.sku}
        />
        <FieldError>{errorOf("sku")}</FieldError>
      </Field>
    </div>
  );
}

export function PackVariants({
  errors,
  onChange,
  onSelect,
  pack,
  selectedKey,
  shown,
  value,
}: {
  errors: Partial<Record<string, string>>;
  onChange: (variants: VariantDraft[]) => void;
  onSelect: (key: string | undefined) => void;
  pack?: Pack;
  selectedKey: string | undefined;
  shown: languageCode;
  value: VariantDraft[];
}) {
  const { locale } = useLocales();
  const selected =
    value.find(({ key }) => key === selectedKey) ?? value[0] ?? undefined;
  const fieldOf = (field: string) =>
    selected ? `variants[${value.indexOf(selected)}].${field}` : field;
  const errorOf = (field: string) => errors[fieldOf(field)];
  const failed = (index: number) =>
    Object.keys(errors).some((field) =>
      field.startsWith(`variants[${index}].`),
    );
  const update = (patch: Partial<VariantDraft>) =>
    selected &&
    onChange(
      value.map((variant) =>
        variant.key === selected.key ? { ...variant, ...patch } : variant,
      ),
    );
  const setSlots = (slots: SlotDraft[]) => update({ slots });
  const nameOf = (variant: VariantDraft, index: number) =>
    variant.names[locale]?.trim() || `variant ${index + 1}`;
  const add = () => {
    const created = newVariant();
    onChange([...value, created]);
    onSelect(created.key);
  };
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-end justify-between gap-2 border-b">
        <div
          aria-label="Pack variants"
          className="flex flex-wrap"
          role="tablist"
        >
          {value.map((variant, index) => {
            const active = variant.key === selected?.key;
            return (
              <button
                aria-selected={active}
                className={`-mb-px border-b-2 px-3 py-2 text-sm whitespace-nowrap first-letter:uppercase ${active ? "border-foreground font-medium" : "text-muted-foreground hover:text-foreground border-transparent"}`}
                key={variant.key}
                onClick={() => onSelect(variant.key)}
                role="tab"
                type="button"
              >
                {nameOf(variant, index)}
                <span className="text-muted-foreground font-normal">
                  {Number.isInteger(variant.price)
                    ? ` · ${formatPrice(variant.price)}`
                    : ""}
                </span>
                {failed(index) ? (
                  <span className="bg-destructive ml-1.5 inline-block size-1.5 rounded-full align-middle">
                    <span className="sr-only">, needs fixing</span>
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
        <Button
          className="mb-1.5"
          onClick={add}
          size="sm"
          type="button"
          variant="outline"
        >
          <PlusIcon data-icon="inline-start" />
          Add Variant
        </Button>
      </div>

      {selected ? (
        <div className="grid gap-4" role="tabpanel">
          <VariantFields
            errorOf={errorOf}
            fieldOf={fieldOf}
            onChange={update}
            shown={shown}
            variant={selected}
          />

          {selected.slots.length ? (
            <div className="overflow-hidden rounded-lg border">
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead>Item</TableHead>
                    <TableHead>Qty per pack</TableHead>
                    <TableHead className="text-right">Bought apart</TableHead>
                    <TableHead className="text-right">Stock</TableHead>
                    <TableHead className="w-28 pr-3">
                      <span className="sr-only">Actions</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {selected.slots.map((slot, index) => (
                    <SlotRow
                      index={index}
                      key={slot.key}
                      moves={{
                        up: swappable(selected, index - 1),
                        down: swappable(selected, index),
                      }}
                      onChange={(next) =>
                        setSlots(
                          selected.slots.map((one) =>
                            one.key === slot.key ? next : one,
                          ),
                        )
                      }
                      onMove={(by) => {
                        const slots = [...selected.slots];
                        const [moved] = slots.splice(index, 1);
                        if (moved) {
                          slots.splice(index + by, 0, moved);
                          setSlots(slots);
                        }
                      }}
                      onRemove={() =>
                        setSlots(
                          selected.slots.filter(({ key }) => key !== slot.key),
                        )
                      }
                      slot={slot}
                    />
                  ))}
                </TableBody>
              </Table>
            </div>
          ) : (
            <p
              className={`rounded-lg border border-dashed px-4 py-6 text-center text-sm ${errorOf("slots") ? "border-destructive text-destructive" : "text-muted-foreground"}`}
            >
              {errorOf("slots") ??
                "No items yet. Search the variants, stocks or collections this pack holds."}
            </p>
          )}

          {selected.slots.length < ProductModel.MAX_BUNDLE_SLOTS ? (
            <div className="max-w-md">
              <ComponentPicker
                label="Add an item"
                onPick={(option) =>
                  setSlots([
                    ...selected.slots,
                    {
                      key: crypto.randomUUID(),
                      quantity: 1,
                      options: [option],
                    },
                  ])
                }
                taken={
                  new Set(
                    selected.slots
                      .filter((slot) => !isChoice(slot))
                      .flatMap(({ options }) =>
                        options.map(({ target }) => targetKey(target)),
                      ),
                  )
                }
              />
            </div>
          ) : null}

          <Summary variant={selected} />
          <AssembleNote
            saved={pack?.variants.find(({ id }) => id === selected.id)}
            variant={selected}
          />

          {value.length > 1 ? (
            <div>
              <Button
                onClick={() => {
                  onChange(value.filter(({ key }) => key !== selected.key));
                  onSelect(undefined);
                }}
                size="sm"
                type="button"
                variant="destructive"
              >
                <Trash2Icon data-icon="inline-start" />
                Remove {nameOf(selected, value.indexOf(selected))}
              </Button>
            </div>
          ) : null}
        </div>
      ) : (
        <p
          className={`text-sm ${errors.variants ? "text-destructive" : "text-muted-foreground"}`}
        >
          {errors.variants ?? "Add a variant to choose what the pack holds."}
        </p>
      )}
    </div>
  );
}
