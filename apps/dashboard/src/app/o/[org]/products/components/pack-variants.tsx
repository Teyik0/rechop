import type { languageCode } from "@rechop/server/modules/locales/model";
import { resolveText } from "@rechop/server/modules/locales/resolve";
import * as ProductModel from "@rechop/server/modules/products/model";
import { Badge } from "@rechop/ui/components/badge";
import { Button } from "@rechop/ui/components/button";
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from "@rechop/ui/components/combobox";
import { Field, FieldError, FieldLabel } from "@rechop/ui/components/field";
import { Input } from "@rechop/ui/components/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@rechop/ui/components/table";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@rechop/ui/components/tabs";
import { cn } from "@rechop/ui/lib/utils";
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

import { Link } from "../../../../../components/link";
import { toastProblem } from "../../../../../components/toaster";
import { api } from "../../../../../lib/api";
import {
  formatAmount,
  formatCount,
  formatList,
  formatPercent,
  formatPrice,
  languageName,
  plural,
  typedName,
} from "../../../../../lib/format";
import { useLocales } from "../../../../../lib/locales";
import type { PriceList } from "../../../../../lib/prices";
import {
  formatPrices,
  listLabel,
  priceIn,
  usePriceLists,
  withPrice,
} from "../../../../../lib/prices";
import { m } from "../../../../../paraglide/messages";
import { AssembleDialog } from "./pack-assembly";
import type {
  Found,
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
  notSoldApart,
  slotPrice,
  soldLists,
  targetKey,
  uncharged,
} from "./pack-draft";
import { PriceInput } from "./price-inputs";
import type { ImageDraft } from "./product-images";
import { STATUS } from "./products-query";
import { STOCK_STATE } from "./stock";
import { VariantImages } from "./variant-images";

const FOUND = {
  variant: (
    found: Extract<Found, { kind: "variant" }>,
    locale: languageCode,
    lists: PriceList[],
  ) => ({
    key: targetKey({ variantId: found.variantId }),
    name: resolveText(found.productName, locale),
    label: found.label && resolveText(found.label, locale),
    detail:
      [found.sku, found.productStatus === "DRAFT" ? m.packs_draft() : null]
        .filter(Boolean)
        .join(" · ") || m.packs_variant(),
    end: [
      ...formatPrices(found.prices, lists),
      found.available === null
        ? m.packs_untracked()
        : formatCount(found.available),
    ].join(" · "),
  }),
  stock: (found: Extract<Found, { kind: "stock" }>, locale: languageCode) => ({
    key: targetKey({ inventoryId: found.inventoryId }),
    name: found.name,
    label: null,
    detail: found.owner
      ? m.packs_found_stock({ owner: resolveText(found.owner, locale) })
      : m.packs_found_shared(),
    end: formatCount(found.available),
  }),
  collection: (
    found: Extract<Found, { kind: "collection" }>,
    locale: languageCode,
  ) => ({
    key: targetKey({ collectionId: found.collectionId }),
    name: resolveText(found.name, locale),
    label: null,
    detail: m.packs_found_collection(),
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

const shownOf = (
  found: Found,
  locale: languageCode,
  lists: PriceList[],
): Shown =>
  (
    FOUND[found.kind] as (
      one: Found,
      code: languageCode,
      priced: PriceList[],
    ) => Shown
  )(found, locale, lists);

const NOTHING_FOUND = {
  q: "",
  items: [],
  more: false,
  skip: 0,
  status: "done" as const,
};

const SEARCH_EMPTY = {
  searching: m.packs_searching,
  failed: m.packs_search_failed,
  done: m.packs_search_none,
};

function ComponentPicker({
  label: text,
  onPick,
  placeholder,
  taken,
}: {
  label: string;
  placeholder?: string;
  onPick: (option: OptionDraft) => void;
  taken: Set<string>;
}) {
  const { locale } = useLocales();
  const lists = usePriceLists();
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<{
    q: string;
    items: Found[];
    more: boolean;
    skip: number;
    status: keyof typeof SEARCH_EMPTY;
  }>(NOTHING_FOUND);
  const request = useRef(0);
  const search = async (next: string, skip = 0) => {
    request.current += 1;
    const id = request.current;
    const q = next.trim();
    if (!q) {
      setFound(NOTHING_FOUND);
      return;
    }
    setFound((current) => ({
      ...(skip ? current : { ...NOTHING_FOUND, q: next }),
      status: "searching",
    }));
    const { data, error } = await api.products.components.get({
      query: { q, skip },
    });
    if (id !== request.current) {
      return;
    }
    if (error) {
      toastProblem(error.value);
      setFound((current) => ({ ...current, status: "failed" }));
      return;
    }
    setFound((current) => ({
      q: next,
      status: "done",
      more: data.more,
      skip,
      items: [
        ...(skip ? current.items : []),
        ...data.variants.map((one) => ({ kind: "variant" as const, ...one })),
        ...data.stocks.map((one) => ({ kind: "stock" as const, ...one })),
        ...data.collections.map((one) => ({
          kind: "collection" as const,
          ...one,
        })),
      ],
    }));
  };
  const items = found.items.filter(
    (item) => !taken.has(shownOf(item, locale, lists).key),
  );
  const name = (item: Found) => shownOf(item, locale, lists).name;
  return (
    <Combobox
      filter={null}
      inputValue={query}
      items={found.q === query ? items : []}
      itemToStringLabel={name}
      onInputValueChange={(next) => {
        setQuery(next);
        search(next);
      }}
      onValueChange={(item: Found | null) => {
        if (item) {
          onPick(foundOption(item, locale));
          setQuery("");
          setFound(NOTHING_FOUND);
        }
      }}
      value={null}
    >
      <ComboboxInput
        aria-label={text}
        placeholder={placeholder ?? m.packs_search_placeholder()}
      />
      <ComboboxContent>
        <ComboboxEmpty>
          {query.trim() ? SEARCH_EMPTY[found.status]() : m.packs_search_type()}
        </ComboboxEmpty>
        <ComboboxList>
          {(item: Found) => {
            const shown = shownOf(item, locale, lists);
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
        {found.more && found.q === query ? (
          <Button
            className="m-1"
            disabled={found.status === "searching"}
            onClick={() =>
              search(query, found.skip + ProductModel.MAX_COMPONENT_HITS)
            }
            onMouseDown={(event) => event.preventDefault()}
            size="sm"
            type="button"
            variant="ghost"
          >
            {found.status === "searching"
              ? m.packs_searching()
              : m.packs_search_more()}
          </Button>
        ) : null}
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

const KIND_DETAIL = {
  variant: () => null,
  stock: m.packs_option_stock,
  collection: m.packs_option_collection,
} satisfies Record<OptionDraft["kind"], () => string | null>;

function OptionName({ option }: { option: OptionDraft }) {
  const detail = option.detail ?? KIND_DETAIL[option.kind]();
  return (
    <span className="grid min-w-0">
      <span className="flex min-w-0 items-center gap-1.5">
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
          <Badge variant="secondary">{m.common_stock()}</Badge>
        ) : null}
        {option.kind === "collection" ? (
          <Badge variant="secondary">{m.packs_collection()}</Badge>
        ) : null}
        {option.product && option.product.status !== "PUBLISHED" ? (
          <Badge className="bg-warning/10 text-warning dark:bg-warning/20">
            {STATUS[option.product.status]()}
          </Badge>
        ) : null}
      </span>
      {detail ? (
        <span className="text-muted-foreground truncate text-xs">{detail}</span>
      ) : null}
    </span>
  );
}

function StockCell({ options }: { options: OptionDraft[] }) {
  const states = options.map(({ stockState }) => stockState);
  if (states.includes(null)) {
    return (
      <span className="text-muted-foreground text-xs">{m.packs_depends()}</span>
    );
  }
  let state = states[0] ?? "in";
  if (states.length > 1) {
    state = states.every((one) => one === "out") ? "out" : "in";
    if (state === "in" && states.some((one) => one !== "in")) {
      state = "low";
    }
  }
  const [tone, text] = STOCK_STATE[state];
  return <span className={`text-xs ${tone}`}>{text()}</span>;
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
        aria-label={m.packs_fewer({ what: text })}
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
        aria-label={m.packs_more({ what: text })}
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

const extraLabel = (list: PriceList, sold: PriceList[]) => {
  if (sold.length === 1) {
    return m.packs_extra();
  }
  const alike = sold.filter(({ currency }) => currency === list.currency);
  return m.packs_extra_in({
    store: alike.length === 1 ? list.currency : list.name,
  });
};

function OptionExtras({
  missing,
  onChange,
  option,
  sold,
}: {
  missing: PriceList[];
  onChange: (surcharges: OptionDraft["surcharges"]) => void;
  option: OptionDraft;
  sold: PriceList[];
}) {
  return (
    <div className="flex flex-wrap gap-2 pl-11.5">
      {sold.map((list) => (
        <Field className="w-28 gap-1" key={list.id}>
          <FieldLabel
            className="text-muted-foreground block truncate text-xs font-normal"
            htmlFor={`${option.key}-${list.id}`}
            title={listLabel(list)}
          >
            {extraLabel(list, sold)}
            <span className="sr-only">
              {m.packs_extra_for({ name: option.name })}
            </span>
          </FieldLabel>
          <PriceInput
            aria-invalid={missing.includes(list)}
            className="h-8"
            id={`${option.key}-${list.id}`}
            onChange={(cents) =>
              onChange(withPrice(option.surcharges, list, cents))
            }
            placeholder={`+${formatAmount(0)}`}
            value={priceIn(option.surcharges, list) ?? Number.NaN}
          />
        </Field>
      ))}
    </div>
  );
}

function SlotRow({
  index,
  moves,
  onChange,
  onMove,
  onRemove,
  slot,
  sold,
}: {
  index: number;
  moves: { down: boolean; up: boolean };
  onChange: (slot: SlotDraft) => void;
  onMove: (by: -1 | 1) => void;
  onRemove: () => void;
  slot: SlotDraft;
  sold: PriceList[] | null;
}) {
  const choice = isChoice(slot);
  const [adding, setAdding] = useState(false);
  const [first] = slot.options;
  const name = choice
    ? m.packs_slot({ number: index + 1 })
    : (first?.name ?? m.packs_item());
  const lists = usePriceLists();
  const apart = new Set(
    lists.flatMap((list) => {
      const value = slotPrice(slot, list.id);
      return value === null ? [] : [formatPrice(value, list.currency)];
    }),
  );
  const line = cn("flex h-9 items-center", choice && "mt-6");
  return (
    <TableRow>
      <TableCell className="min-w-48 py-3 align-top whitespace-normal">
        {choice ? (
          <span className="text-muted-foreground mb-2 block h-4 text-xs font-medium">
            {slot.quantity === 1
              ? m.packs_customer_picks_one()
              : m.packs_customer_picks({ count: slot.quantity })}
          </span>
        ) : null}
        <ul className="grid gap-2">
          {slot.options.map((option) => (
            <li className="grid gap-1.5" key={option.key}>
              <div className="flex h-9 items-center gap-2.5">
                <OptionIcon option={option} />
                <OptionName option={option} />
                {choice ? (
                  <Button
                    aria-label={m.packs_option_remove({
                      option: option.name,
                      slot: name,
                    })}
                    className="ml-auto shrink-0"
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
                ) : null}
              </div>
              {choice && sold ? (
                <OptionExtras
                  missing={uncharged(slot, option, sold)}
                  onChange={(surcharges) =>
                    onChange({
                      ...slot,
                      options: slot.options.map((one) =>
                        one.key === option.key ? { ...one, surcharges } : one,
                      ),
                    })
                  }
                  option={option}
                  sold={sold}
                />
              ) : null}
            </li>
          ))}
        </ul>
        {slot.options.length < ProductModel.MAX_SLOT_OPTIONS &&
        (choice || adding) ? (
          <div className="mt-2 max-w-80">
            <ComponentPicker
              label={m.packs_choice_add_to({ slot: name })}
              onPick={(option) => {
                setAdding(false);
                onChange({ ...slot, options: [...slot.options, option] });
              }}
              placeholder={m.packs_choice_add()}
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
            {m.packs_choice_let()}
          </Button>
        )}
      </TableCell>
      <TableCell className="py-3 align-top">
        <div className={line}>
          <Stepper
            label={m.packs_per_pack_of({ name })}
            onChange={(quantity) => onChange({ ...slot, quantity })}
            value={slot.quantity}
          />
        </div>
      </TableCell>
      <TableCell className="py-3 align-top">
        <div className={cn(line, "flex-col items-end justify-center")}>
          <span className="tabular-nums">
            {apart.size ? (
              [...apart].join(" · ")
            ) : (
              <span className="text-muted-foreground">
                {lists.every((list) => notSoldApart(slot, list.id))
                  ? m.packs_not_apart()
                  : "—"}
              </span>
            )}
          </span>
          <StockCell options={slot.options} />
        </div>
      </TableCell>
      <TableCell className="py-3 pr-3 align-top">
        <div className={cn(line, "justify-end gap-0.5")}>
          <Button
            aria-label={m.packs_up({ name })}
            disabled={!moves.up}
            onClick={() => onMove(-1)}
            size="icon-sm"
            type="button"
            variant="ghost"
          >
            <ArrowUpIcon />
          </Button>
          <Button
            aria-label={m.packs_down({ name })}
            disabled={!moves.down}
            onClick={() => onMove(1)}
            size="icon-sm"
            type="button"
            variant="ghost"
          >
            <ArrowDownIcon />
          </Button>
          <Button
            aria-label={m.packs_remove({ name })}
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

const chargedLists = (
  { prices, slots }: VariantDraft,
  lists: PriceList[],
): PriceList[] | null => {
  const sold = soldLists(prices, lists);
  return sold.length && slots.some(isChoice) ? sold : null;
};

function ListSummary({
  list,
  titled,
  variant,
}: {
  list: PriceList;
  titled: boolean;
  variant: VariantDraft;
}) {
  const money = (cents: number) => formatPrice(cents, list.currency);
  const value = apartValue(variant, list.id);
  const price = priceIn(variant.prices, list);
  const saving = value !== null && price !== undefined ? value - price : null;
  const unsold = variant.slots.filter((slot) =>
    notSoldApart(slot, list.id),
  ).length;
  const stats = [
    [
      m.packs_apart(),
      value === null ? "—" : money(value),
      "",
      unsold ? m.packs_apart_missing(plural(unsold)) : null,
    ],
    [
      m.packs_price(),
      price === undefined ? m.packs_not_sold() : money(price),
      "",
      null,
    ],
    [
      m.packs_saves(),
      saving === null
        ? "—"
        : `${money(saving)}${value ? ` · ${formatPercent(saving / value)}` : ""}`,
      saving !== null && saving > 0 ? "text-success" : "text-warning",
      null,
    ],
  ] as const;
  return (
    <div className="grid gap-1.5">
      {titled ? (
        <p className="text-muted-foreground text-xs font-medium">
          {listLabel(list)}
        </p>
      ) : null}
      <dl className="ring-foreground/10 grid grid-cols-3 gap-px overflow-hidden rounded-lg ring-1">
        {stats.map(([term, text, tone, note]) => (
          <div
            className="bg-card grid content-start gap-0.5 px-4 py-3"
            key={term}
          >
            <dt className="text-muted-foreground text-xs">{term}</dt>
            <dd className={`text-base font-semibold tabular-nums ${tone}`}>
              {text}
            </dd>
            {note ? (
              <dd className="text-muted-foreground text-xs">{note}</dd>
            ) : null}
          </div>
        ))}
      </dl>
    </div>
  );
}

function Summary({ variant }: { variant: VariantDraft }) {
  const lists = usePriceLists();
  const priced = lists.filter(
    (list) => priceIn(variant.prices, list) !== undefined,
  );
  const shown = priced.length ? priced : lists.slice(0, 1);
  return (
    <div className="grid gap-3">
      {shown.map((list) => (
        <ListSummary
          key={list.id}
          list={list}
          titled={lists.length > 1}
          variant={variant}
        />
      ))}
    </div>
  );
}

const readyLead = (ready: number, available: number) => {
  const more = available - ready;
  if (!ready) {
    return m.packs_ready_none(plural(more));
  }
  return more
    ? m.packs_ready_more({ ready: formatCount(ready), more: formatCount(more) })
    : m.packs_ready_only({ ready: formatCount(ready) });
};

function AssembleNote({
  packName,
  onAssembled,
  saved,
  variant,
}: {
  onAssembled: () => void;
  packName: string;
  saved?: Pack["variants"][number];
  variant: VariantDraft;
}) {
  const limiting = variant.slots
    .flatMap(({ options }) => options)
    .filter(({ stockState }) => stockState === "out" || stockState === "low");
  const names = formatList(
    limiting.map(({ name, detail }) => (detail ? `${name} (${detail})` : name)),
  );
  let text: string = m.packs_reserve_hint();
  let lead = m.packs_stock_follows();
  let tone = "bg-muted/60";
  if (variant.slots.some(isChoice)) {
    lead = m.packs_stock_picks();
  } else if (!saved) {
    text = `${text} ${m.packs_save_first()}`;
  } else if (saved.available !== null) {
    lead = readyLead(saved.ready ?? 0, saved.available);
  }
  if (saved?.stockState === "out") {
    lead = m.packs_stock_out();
    tone = "bg-destructive/10 text-destructive";
  } else if (saved?.stockState === "low") {
    tone = "bg-warning/10";
  }
  if (limiting.length) {
    text = `${m.packs_limited({ names })} ${text}`;
  }
  const assemblable = saved && !saved.choice && saved.available !== null;
  const ready = saved?.ready ?? 0;
  return (
    <div
      className={`flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg px-3 py-2.5 ${tone}`}
    >
      <p className="min-w-0 flex-1 basis-64 text-sm" role="status">
        <span className="font-medium">{lead}</span> {text}
      </p>
      {assemblable ? (
        <div className="flex shrink-0 gap-2">
          {ready ? (
            <AssembleDialog
              available={ready}
              mode="disassemble"
              name={packName}
              onAssembled={onAssembled}
              variantId={saved.id}
            />
          ) : null}
          <AssembleDialog
            available={(saved.available ?? 0) - ready}
            mode="assemble"
            name={packName}
            onAssembled={onAssembled}
            variantId={saved.id}
          />
        </div>
      ) : null}
    </div>
  );
}

function VariantFields({
  errorOf,
  fieldOf,
  images,
  name,
  onChange,
  onImages,
  shown,
  variant,
}: {
  errorOf: (field: string) => string | undefined;
  fieldOf: (field: string) => string;
  images: ImageDraft[];
  name: string;
  onChange: (patch: Partial<VariantDraft>) => void;
  onImages: (images: ImageDraft[]) => void;
  shown: languageCode;
  variant: VariantDraft;
}) {
  const { locale, locales, withText } = useLocales();
  const live = locales.some(({ code, enabled }) => enabled && code === shown);
  const lists = usePriceLists();
  const nameError = errorOf(`name.${shown}`);
  return (
    <div className="grid gap-3 sm:grid-cols-[max-content_minmax(0,2fr)_minmax(0,1fr)]">
      <Field className="w-auto">
        <FieldLabel>{m.common_images()}</FieldLabel>
        <div>
          <VariantImages
            images={images}
            name={name}
            onChange={(keys) => onChange({ images: keys })}
            onImages={onImages}
            value={variant.images}
          />
        </div>
      </Field>
      <Field data-invalid={Boolean(nameError)}>
        <FieldLabel htmlFor={`${variant.key}-name`} required={live}>
          {m.packs_variant_name({ language: languageName(shown) })}
        </FieldLabel>
        <Input
          aria-invalid={Boolean(nameError)}
          autoComplete="off"
          id={`${variant.key}-name`}
          lang={shown}
          name={fieldOf(`name.${shown}`)}
          onChange={(e) =>
            onChange({
              names: withText(variant.names, shown, typedName(e.target.value)),
            })
          }
          placeholder={
            shown === locale
              ? m.packs_variant_name_placeholder()
              : variant.names[locale]
          }
          required={live}
          spellCheck={false}
          value={variant.names[shown] ?? ""}
        />
        <FieldError>{nameError}</FieldError>
      </Field>
      <Field data-invalid={Boolean(errorOf("sku"))}>
        <FieldLabel htmlFor={`${variant.key}-sku`}>{m.packs_sku()}</FieldLabel>
        <Input
          aria-invalid={Boolean(errorOf("sku"))}
          autoComplete="off"
          id={`${variant.key}-sku`}
          name={fieldOf("sku")}
          onChange={(e) => onChange({ sku: e.target.value })}
          placeholder={m.packs_optional()}
          spellCheck={false}
          value={variant.sku}
        />
        <FieldError>{errorOf("sku")}</FieldError>
      </Field>
      <Field
        className="sm:col-span-3"
        data-invalid={Boolean(errorOf("prices"))}
      >
        <FieldLabel required>{m.packs_price()}</FieldLabel>
        <div className="flex flex-wrap gap-3">
          {lists.map((list, index) => (
            <div className="grid gap-1" key={list.id}>
              <label
                className="text-muted-foreground text-xs"
                htmlFor={`${variant.key}-price-${list.id}`}
              >
                {listLabel(list)}
              </label>
              <PriceInput
                aria-invalid={Boolean(errorOf("prices"))}
                className="w-32"
                id={`${variant.key}-price-${list.id}`}
                name={index === 0 ? fieldOf("prices") : undefined}
                onChange={(cents) =>
                  onChange({
                    prices: withPrice(variant.prices, list, cents),
                  })
                }
                placeholder={m.packs_not_sold()}
                value={priceIn(variant.prices, list) ?? Number.NaN}
              />
            </div>
          ))}
        </div>
        <FieldError>{errorOf("prices")}</FieldError>
      </Field>
    </div>
  );
}

export function PackVariants({
  errors,
  images,
  onAssembled,
  onChange,
  onImages,
  onSelect,
  pack,
  selectedKey,
  shown,
  value,
}: {
  errors: Partial<Record<string, string>>;
  images: ImageDraft[];
  onAssembled: () => void;
  onChange: (variants: VariantDraft[]) => void;
  onImages: (images: ImageDraft[]) => void;
  onSelect: (key: string | undefined) => void;
  pack?: Pack;
  selectedKey: string | undefined;
  shown: languageCode;
  value: VariantDraft[];
}) {
  const { locale } = useLocales();
  const lists = usePriceLists();
  const selected = value.find(({ key }) => key === selectedKey) ?? value[0];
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
  const sold = selected ? chargedLists(selected, lists) : null;
  const nameOf = (variant: VariantDraft, index: number) =>
    variant.names[locale]?.trim() ||
    m.packs_variant_number({ number: index + 1 });
  const add = () => {
    const created = newVariant();
    onChange([...value, created]);
    onSelect(created.key);
  };
  return (
    <Tabs
      className="gap-4"
      onValueChange={(key: string) => onSelect(key)}
      value={selected?.key ?? null}
    >
      <div className="flex flex-wrap items-end justify-between gap-2 border-b">
        <TabsList
          aria-label={m.packs_variants_list()}
          className="h-auto flex-wrap justify-start p-0"
          variant="line"
        >
          {value.map((variant, index) => (
            <TabsTrigger
              className="flex-none px-3 py-2 after:bottom-[-1px]"
              key={variant.key}
              value={variant.key}
            >
              <span className="inline-block first-letter:uppercase">
                {nameOf(variant, index)}
              </span>
              {formatPrices(variant.prices, lists).length ? (
                <span className="text-muted-foreground font-normal">
                  · {formatPrices(variant.prices, lists)[0]}
                </span>
              ) : null}
              {failed(index) ? (
                <span className="bg-destructive inline-block size-1.5 rounded-full">
                  <span className="sr-only">{m.packs_needs_fixing()}</span>
                </span>
              ) : null}
            </TabsTrigger>
          ))}
        </TabsList>
        <Button
          className="mb-1.5"
          onClick={add}
          size="sm"
          type="button"
          variant="outline"
        >
          <PlusIcon data-icon="inline-start" />
          {m.products_variant_add()}
        </Button>
      </div>

      {selected ? (
        <TabsContent className="grid gap-4" value={selected.key}>
          <VariantFields
            errorOf={errorOf}
            fieldOf={fieldOf}
            images={images}
            name={nameOf(selected, value.indexOf(selected))}
            onChange={update}
            onImages={onImages}
            shown={shown}
            variant={selected}
          />

          {selected.slots.length ? (
            <div className="overflow-hidden rounded-lg border">
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead>{m.packs_item_title()}</TableHead>
                    <TableHead>{m.packs_per_pack()}</TableHead>
                    <TableHead className="text-right">
                      {m.packs_apart()}
                    </TableHead>
                    <TableHead className="w-28 pr-3">
                      <span className="sr-only">{m.common_actions()}</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {selected.slots.map((slot, index) => (
                    <SlotRow
                      index={index}
                      key={slot.key}
                      moves={{
                        up: index > 0,
                        down: index < selected.slots.length - 1,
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
                      sold={sold}
                    />
                  ))}
                </TableBody>
              </Table>
            </div>
          ) : (
            <p
              className={`rounded-lg border border-dashed px-4 py-6 text-center text-sm outline-none ${errorOf("slots") ? "border-destructive text-destructive" : "text-muted-foreground"}`}
              id={fieldOf("slots")}
              tabIndex={-1}
            >
              {errorOf("slots") ?? m.packs_no_items()}
            </p>
          )}

          {errorOf("surcharges") ? (
            <FieldError
              className="outline-none"
              id={fieldOf("surcharges")}
              tabIndex={-1}
            >
              {errorOf("surcharges")}
            </FieldError>
          ) : null}

          {selected.slots.length < ProductModel.MAX_BUNDLE_SLOTS ? (
            <div className="max-w-md">
              <ComponentPicker
                label={m.packs_item_add()}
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
            onAssembled={onAssembled}
            packName={nameOf(selected, value.indexOf(selected))}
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
                {m.packs_remove({
                  name: nameOf(selected, value.indexOf(selected)),
                })}
              </Button>
            </div>
          ) : null}
        </TabsContent>
      ) : (
        <p className="text-muted-foreground text-sm">{m.packs_no_variants()}</p>
      )}
    </Tabs>
  );
}
