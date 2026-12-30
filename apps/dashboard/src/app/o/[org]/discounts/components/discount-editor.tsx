import * as DiscountModel from "@rechop/server/modules/discounts/model";
import { localized } from "@rechop/server/modules/locales/model";
import { SHOP_TIME_ZONE } from "@rechop/server/modules/orders/model";
import {
  MAX_PRICE,
  MAX_PRICED_STORES,
} from "@rechop/server/modules/price-lists/constants";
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
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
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
  FieldGroup,
  FieldLabel,
} from "@rechop/ui/components/field";
import type { AnyFormApi, focusFirstError } from "@rechop/ui/components/form";
import { submitOnce, useAppForm } from "@rechop/ui/components/form";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from "@rechop/ui/components/input-group";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@rechop/ui/components/popover";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@rechop/ui/components/table";
import {
  ToggleGroup,
  ToggleGroupItem,
} from "@rechop/ui/components/toggle-group";
import type { UnwrapSchema } from "elysia";
import { t } from "elysia";
import {
  CalendarIcon,
  CopyIcon,
  DownloadIcon,
  PlusIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { useCallback, useRef, useState } from "react";
import { toast } from "sonner";

import { AiFilled, useChatForm } from "../../../../../components/chat";
import { ConfirmDelete } from "../../../../../components/confirm-delete";
import { Link, useNavigate } from "../../../../../components/link";
import { LocalCalendar } from "../../../../../components/local-calendar";
import { RequiredNote } from "../../../../../components/required-note";
import { toastProblem } from "../../../../../components/toaster";
import { UnsavedBar } from "../../../../../components/unsaved-bar";
import { api } from "../../../../../lib/api";
import {
  currencySign,
  formatAmount,
  formatAmounts,
  formatCount,
  formatDateTime,
  formatList,
  fromShopInput,
  plural,
  toShopInput,
} from "../../../../../lib/format";
import type { Texts } from "../../../../../lib/locales";
import {
  hasEdits,
  LanguageSwitch,
  nameEdits,
  translationsOf,
  useLocales,
  useShownLanguage,
} from "../../../../../lib/locales";
import type { Store } from "../../../../../lib/stores";
import { useStores } from "../../../../../lib/stores";
import { useLatest } from "../../../../../lib/use-latest";
import { m } from "../../../../../paraglide/messages";
import { problemMessage } from "../../products/components/product-editor";
import type { DraftAmount } from "./amounts";
import {
  amountBreak,
  amountsError,
  limitsCurrencies,
  minimumText,
  sentAmounts,
  shownCurrencies,
  withAmount,
  withoutValues,
} from "./amounts";
import {
  MissingCurrencies,
  StateBadge,
  targetCount,
  UsageMeter,
  valueText,
} from "./discounts-table";

type Discount = DiscountModel.discountResult;
type Found = DiscountModel.targetResult;
type Target = Found & { role: DiscountModel.targetRole };
type Codes = DiscountModel.codesBody;

const KINDS = [
  ["PERCENT", m.discounts_kind_percent, m.discounts_kind_percent_hint],
  ["AMOUNT", m.discounts_kind_amount, m.discounts_kind_amount_hint],
  ["FIXED_PRICE", m.discounts_kind_price, m.discounts_kind_price_hint],
  ["BUY_GET", m.discounts_kind_buy_get, m.discounts_kind_buy_get_hint],
  ["FREE_SHIPPING", m.discounts_free_shipping, m.discounts_kind_shipping_hint],
] as const;

const SCOPES = [
  ["all", m.discounts_stores_all, m.discounts_stores_all_hint],
  ["some", m.discounts_stores_some, m.discounts_stores_some_hint],
] as const;

const TRIGGERS = [
  ["code", m.discounts_with_code, m.discounts_with_code_hint],
  ["automatic", m.discounts_automatic, m.discounts_automatic_hint],
] as const;

const ROLES = [
  ["BUY", m.discounts_role_buy, m.discounts_add_target_buy, null],
  [
    "GET",
    m.discounts_role_get,
    m.discounts_add_target_get,
    m.discounts_role_get_hint,
  ],
] as const;

const TARGET_TYPES = [
  ["product", m.common_nav_products, "productId"],
  ["variant", m.discounts_variants, "variantId"],
  ["category", m.discounts_categories, "categoryId"],
  ["collection", m.discounts_collections, "collectionId"],
  ["inventory", m.common_nav_stocks, "inventoryId"],
] as const;

const VALUE_EXAMPLES: Partial<Record<DiscountModel.discountKind, number>> = {
  AMOUNT: 500,
  FIXED_PRICE: 2000,
};

const shopDayAfter = (days: number) => {
  const day = new Date(`${toShopInput(new Date()).slice(0, 10)}T00:00Z`);
  day.setUTCDate(day.getUTCDate() + days);
  return day.toISOString().slice(0, 10);
};

const DATES = [
  [
    "startsAt",
    m.discounts_starts,
    m.discounts_starts_empty,
    "00:00",
    [
      [m.discounts_now, () => toShopInput(new Date())],
      [m.discounts_tomorrow, () => `${shopDayAfter(1)}T00:00`],
      [m.discounts_in_a_week, () => `${shopDayAfter(7)}T00:00`],
    ],
  ],
  [
    "endsAt",
    m.discounts_ends,
    m.discounts_ends_empty,
    "23:59",
    [
      [m.discounts_in_a_week, () => `${shopDayAfter(7)}T23:59`],
      [m.discounts_in_30_days, () => `${shopDayAfter(30)}T23:59`],
    ],
  ],
] as const;

const shopTime = t.String({
  pattern: "^(\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2})?$",
  description: "Paris time as YYYY-MM-DDTHH:mm, or an empty string for none.",
});
const savedFields = t.Object({
  name: localized(DiscountModel.discountName),
  ...t.Omit(t.Object(DiscountModel.ruleFields), ["targets"]).properties,
  targets: t.Array(DiscountModel.discountTarget, {
    description:
      "Copy each target as search_discount_targets returns it, with role BUY (eligible or bought items) or GET (offered items, BUY_GET only).",
  }),
  startsAt: shopTime,
  endsAt: shopTime,
});
const newFields = t.Object({
  ...savedFields.properties,
  automatic: DiscountModel.postBody.properties.automatic,
  codes: DiscountModel.codesBody,
});

const CODE_PATTERN = /^[A-Z0-9_-]{3,32}$/u;
const PREFIX_PATTERN = /^[A-Z0-9_-]{0,16}$/u;
const codeText = (text: string) => text.toUpperCase().replace(/\s/gu, "");

type Names = (saved?: Texts<string>) => Texts<string>;

const fieldsOf = (names: Names, discount?: Discount) => ({
  name: names(discount?.name),
  kind: discount?.kind ?? ("PERCENT" as DiscountModel.discountKind),
  percent: discount?.percent ?? (null as number | null),
  amounts: discount?.amounts ?? ([] as DraftAmount[]),
  storeIds: discount?.storeIds ?? (null as string[] | null),
  appliesTo: discount?.appliesTo ?? ("ORDER" as DiscountModel.discountScope),
  automatic: discount?.automatic ?? false,
  combinable: discount?.combinable ?? false,
  targets: discount?.targets ?? ([] as Target[]),
  minQuantity: discount?.minQuantity ?? 1,
  getQuantity: discount?.getQuantity ?? (null as number | null),
  gift: discount?.gift ?? false,
  oncePerCustomer: discount?.oncePerCustomer ?? false,
  active: discount?.active ?? true,
  startsAt: discount ? toShopInput(discount.startsAt) : "",
  endsAt: discount?.endsAt ? toShopInput(discount.endsAt) : "",
  codes: { code: "" } as Codes,
});
type Fields = ReturnType<typeof fieldsOf>;

const QUANTITY_LABELS = {
  PERCENT: m.discounts_min_items,
  AMOUNT: m.discounts_min_items,
  FREE_SHIPPING: m.discounts_min_items,
  FIXED_PRICE: m.discounts_group_items,
  BUY_GET: m.discounts_bought_items,
} as const;

const itemsOnly = ({ kind }: Pick<Fields, "kind">) => kind === "FIXED_PRICE";

const scopeOf = (value: Pick<Fields, "kind" | "appliesTo">) => {
  if (value.kind === "BUY_GET") {
    return value.appliesTo === "ITEMS" ? "BUY_GET" : "GET_ONLY";
  }
  return itemsOnly(value) || value.appliesTo === "ITEMS" ? "ITEMS" : "ORDER";
};

const rolesOf = (scope: ReturnType<typeof scopeOf>) =>
  ROLES.filter(
    ([role]) =>
      scope === "BUY_GET" ||
      (scope === "GET_ONLY" ? role === "GET" : role === "BUY"),
  );

const quantityError = (value: number | null, least: number) =>
  value !== null && Number.isInteger(value) && value >= least && value <= 100
    ? undefined
    : m.discounts_quantity_range({ least });

function ruleOf(value: Fields, saved?: Discount) {
  const kept = (field: "startsAt" | "endsAt") =>
    saved?.[field] && value[field] === toShopInput(saved[field])
      ? saved[field]
      : undefined;
  const { kind } = value;
  const buyGet = kind === "BUY_GET";
  const appliesTo = itemsOnly(value) ? "ITEMS" : value.appliesTo;
  const roles: DiscountModel.targetRole[] = rolesOf(
    scopeOf({ ...value, appliesTo }),
  ).map(([role]) => role);
  return {
    kind,
    percent: buyGet || kind === "PERCENT" ? value.percent : null,
    amounts: sentAmounts(kind, value.amounts),
    storeIds: value.storeIds,
    appliesTo,
    combinable: value.combinable,
    targets:
      appliesTo === "ITEMS" || buyGet
        ? value.targets
            .filter(({ role }) => roles.includes(role))
            .map(
              ({ type, id, role }) =>
                ({
                  [TARGET_TYPES.find(([key]) => key === type)?.[2] ??
                  "productId"]: id,
                  role,
                }) as DiscountModel.target,
            )
        : [],
    minQuantity: value.minQuantity,
    ...(buyGet
      ? { getQuantity: value.getQuantity ?? 1, gift: value.gift }
      : {}),
    oncePerCustomer: value.oncePerCustomer,
    active: value.active,
    startsAt:
      kept("startsAt") ??
      (value.startsAt ? fromShopInput(value.startsAt) : new Date()),
    endsAt:
      kept("endsAt") ?? (value.endsAt ? fromShopInput(value.endsAt) : null),
  };
}

const reachText = (saved: Discount, targets: Target[]) => {
  if (!sameTargets(saved.targets, targets)) {
    return m.discounts_reach_stale();
  }
  const { variants, products } = saved.reach;
  return products === null
    ? m.discounts_reach_over({
        variants: targetCount("variant", DiscountModel.REACH_CAP),
      })
    : m.discounts_reach({
        products: targetCount("product", products),
        variants: targetCount("variant", variants),
      });
};

const sameTargets = (a: Target[], b: Target[]) =>
  a.length === b.length &&
  a.every(
    ({ type, id, role }, i) =>
      b[i]?.type === type && b[i]?.id === id && b[i]?.role === role,
  );

const countsText = (targets: Target[]) => {
  const counts = TARGET_TYPES.map(([type]) => ({
    type,
    count: targets.filter((target) => target.type === type).length,
  })).filter(({ count }) => count);
  return counts.length
    ? counts.map(({ type, count }) => targetCount(type, count)).join(", ")
    : "";
};

const scopeText = (value: Fields) => {
  const of = (role: DiscountModel.targetRole) =>
    countsText(value.targets.filter((target) => target.role === role));
  if (value.kind === "BUY_GET") {
    const bought =
      value.appliesTo === "ITEMS"
        ? of("BUY") || m.discounts_sum_no_item()
        : m.discounts_any_item();
    return m.discounts_sum_buy_get({
      bought,
      given: of("GET") || m.discounts_sum_no_item(),
    });
  }
  return itemsOnly(value) || value.appliesTo === "ITEMS"
    ? m.discounts_sum_on({ items: of("BUY") || m.discounts_sum_no_item() })
    : m.discounts_sum_whole();
};

const hasOffer = ({ kind, percent, amounts }: Fields) =>
  kind === "FREE_SHIPPING" ||
  (kind === "PERCENT" || kind === "BUY_GET"
    ? percent !== null
    : sentAmounts(kind, amounts).length > 0);

const storesText = (storeIds: string[] | null, stores: Store[]) => {
  if (!storeIds) {
    return stores.length > 1 ? m.discounts_sum_every_store() : undefined;
  }
  const names = stores
    .filter(({ id }) => storeIds.includes(id))
    .map(({ name }) => name);
  return names.length
    ? m.discounts_sum_only_in({ stores: formatList(names) })
    : m.discounts_sum_no_store();
};

const combinableText = ({ kind, combinable }: Fields) => {
  if (kind === "FREE_SHIPPING") {
    return m.discounts_sum_adds();
  }
  return combinable ? m.discounts_sum_combines() : undefined;
};

function summaryOf(value: Fields, stores: Store[]) {
  const amount = hasOffer(value) ? valueText(value) : m.discounts_sum_none();
  const minimums = minimumText(value.amounts);
  return [
    `${amount} ${scopeText(value)}`,
    storesText(value.storeIds, stores),
    value.automatic ? m.discounts_sum_automatic() : m.discounts_sum_code(),
    value.kind !== "BUY_GET" &&
    value.kind !== "FIXED_PRICE" &&
    value.minQuantity > 1
      ? m.discounts_sum_from_items(plural(value.minQuantity))
      : undefined,
    minimums
      ? m.discounts_sum_minimum({ amount: minimums })
      : m.discounts_sum_no_minimum(),
    combinableText(value),
    value.kind === "BUY_GET" && value.gift ? m.discounts_sum_gift() : undefined,
    value.oncePerCustomer ? m.discounts_once() : undefined,
    value.endsAt
      ? m.discounts_sum_until({
          date: formatDateTime(fromShopInput(value.endsAt)),
        })
      : m.discounts_sum_no_end(),
  ]
    .filter(Boolean)
    .join(" · ");
}

function downloadCodes(name: string, codes: Discount["codes"]) {
  const csv = [
    "code,used,usageLimit",
    ...codes.map(({ code, used, usageLimit }) =>
      [code, used, usageLimit ?? ""].join(","),
    ),
  ].join("\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `${name.replace(/[^\w-]+/gu, "-").toLowerCase()}-codes.csv`;
  link.click();
  URL.revokeObjectURL(url);
}

const DISCOUNT_STARTER = {
  label: m.chat_start_discount,
  prompt: m.chat_start_discount_prompt,
};

const CHAT_CLEARS = { kind: ["percent"] };

const SEARCH_EMPTY = {
  searching: m.discounts_searching,
  failed: m.discounts_search_failed,
  done: m.discounts_search_none,
};

const codesError = (codes: Codes) => {
  if (
    codes.usageLimit !== undefined &&
    !(Number.isInteger(codes.usageLimit) && codes.usageLimit >= 1)
  ) {
    return m.discounts_code_uses_wrong();
  }
  if ("code" in codes) {
    return CODE_PATTERN.test(codes.code) ? undefined : m.discounts_code_wrong();
  }
  if (!(
    Number.isInteger(codes.count) &&
    codes.count >= 1 &&
    codes.count <= 500
  )) {
    return m.discounts_code_count_wrong();
  }
  if (!(
    Number.isInteger(codes.length) &&
    codes.length >= 6 &&
    codes.length <= 16
  )) {
    return m.discounts_code_length_wrong();
  }
  return PREFIX_PATTERN.test(codes.prefix)
    ? undefined
    : m.discounts_code_prefix_wrong();
};

function NumberInput({
  "aria-label": ariaLabel,
  id,
  name = id,
  onChange,
  suffix,
  value,
  ...props
}: {
  "aria-label"?: string;
  id: string;
  invalid?: boolean;
  max?: number;
  min?: number;
  name?: string;
  onChange: (value: number | null) => void;
  placeholder?: string;
  required?: boolean;
  step?: number;
  suffix: string;
  value: number | null;
}) {
  return (
    <InputGroup>
      <InputGroupInput
        aria-invalid={props.invalid}
        aria-label={ariaLabel}
        autoComplete="off"
        className="tabular-nums"
        id={id}
        inputMode="decimal"
        max={props.max}
        min={props.min ?? 0}
        name={name}
        onChange={(e) =>
          onChange(
            Number.isNaN(e.target.valueAsNumber)
              ? null
              : e.target.valueAsNumber,
          )
        }
        placeholder={props.placeholder}
        required={props.required}
        step={props.step ?? 1}
        type="number"
        value={value ?? ""}
      />
      <InputGroupAddon align="inline-end">
        <InputGroupText>{suffix}</InputGroupText>
      </InputGroupAddon>
    </InputGroup>
  );
}

function ShopDateTime({
  defaultTime,
  id,
  invalid,
  onChange,
  presets,
  value,
}: {
  defaultTime: string;
  id: string;
  invalid: boolean;
  onChange: (value: string) => void;
  presets: (typeof DATES)[number][4];
  value: string;
}) {
  const [open, setOpen] = useState(false);
  const [day = "", time = defaultTime] = value.split("T");
  const pick = (next: string) => {
    onChange(next);
    setOpen(false);
  };
  return (
    <Popover onOpenChange={setOpen} open={open}>
      <PopoverTrigger
        render={
          <Button
            aria-invalid={invalid}
            className="w-full justify-start font-normal tabular-nums"
            id={id}
            type="button"
            variant="outline"
          />
        }
      >
        <CalendarIcon data-icon="inline-start" />
        {value ? (
          formatDateTime(fromShopInput(value))
        ) : (
          <span className="text-muted-foreground">
            {m.discounts_pick_date()}
          </span>
        )}
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto flex-row gap-0 p-0">
        <div className="grid min-w-32 content-start gap-0.5 border-e p-2">
          {presets.map(([name, at]) => (
            <Button
              className="justify-start"
              key={name()}
              onClick={() => pick(at())}
              size="sm"
              type="button"
              variant="ghost"
            >
              {name()}
            </Button>
          ))}
        </div>
        <div className="grid gap-3 p-3">
          <LocalCalendar
            className="p-0 [--cell-size:--spacing(8)]"
            defaultMonth={value ? fromShopInput(value) : undefined}
            mode="single"
            onSelect={(date) =>
              date && onChange(`${toShopInput(date).slice(0, 10)}T${time}`)
            }
            selected={value ? fromShopInput(value) : undefined}
            timeZone={SHOP_TIME_ZONE}
          />
          <InputGroup>
            <InputGroupAddon>
              <InputGroupText>{m.discounts_time()}</InputGroupText>
            </InputGroupAddon>
            <InputGroupInput
              aria-label={m.discounts_time()}
              className="tabular-nums dark:scheme-dark [&::-webkit-calendar-picker-indicator]:hidden"
              disabled={!day}
              onChange={(e) =>
                e.target.value && onChange(`${day}T${e.target.value}`)
              }
              type="time"
              value={time}
            />
            <InputGroupAddon align="inline-end">
              <InputGroupText>{m.discounts_paris()}</InputGroupText>
            </InputGroupAddon>
          </InputGroup>
          <div className="flex justify-between">
            <Button
              disabled={!value}
              onClick={() => pick("")}
              size="sm"
              type="button"
              variant="ghost"
            >
              {m.discounts_clear()}
            </Button>
            <Button onClick={() => setOpen(false)} size="sm" type="button">
              {m.discounts_done()}
            </Button>
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}

function CodesFields({
  onChange,
  value,
}: {
  onChange: (codes: Codes) => void;
  value: Codes;
}) {
  const many = !("code" in value);
  return (
    <FieldGroup>
      <ToggleGroup
        aria-label={m.discounts_codes()}
        className="bg-muted grid w-full grid-cols-[repeat(auto-fit,minmax(11rem,1fr))] p-0.5"
        onValueChange={([next]) => {
          if (next === "one" && many) {
            onChange({ code: "", usageLimit: value.usageLimit });
          }
          if (next === "many" && !many) {
            onChange({
              count: 50,
              prefix: "",
              length: 8,
              usageLimit: value.usageLimit ?? 1,
            });
          }
        }}
        spacing={0.5}
        value={[many ? "many" : "one"]}
      >
        {[
          ["one", m.discounts_one_code()],
          ["many", m.discounts_unique_codes()],
        ].map(([key, text]) => (
          <ToggleGroupItem
            className="text-muted-foreground aria-pressed:bg-background aria-pressed:text-foreground h-7 aria-pressed:shadow-xs"
            key={key}
            value={key}
          >
            {text}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      {many ? (
        <>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(9rem,1fr))] gap-4">
            <Field>
              <FieldLabel htmlFor="codes-count" required>
                {m.discounts_how_many()}
              </FieldLabel>
              <NumberInput
                id="codes-count"
                max={500}
                min={1}
                onChange={(count) => onChange({ ...value, count: count ?? 0 })}
                required
                suffix={m.discounts_codes_unit()}
                value={value.count}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="codes-prefix">
                {m.discounts_prefix()}
              </FieldLabel>
              <InputGroup>
                <InputGroupInput
                  autoComplete="off"
                  className="font-mono uppercase"
                  id="codes-prefix"
                  maxLength={16}
                  name="codes-prefix"
                  onChange={(e) =>
                    onChange({ ...value, prefix: codeText(e.target.value) })
                  }
                  placeholder={m.discounts_prefix_placeholder()}
                  spellCheck={false}
                  value={value.prefix}
                />
              </InputGroup>
            </Field>
          </div>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(9rem,1fr))] gap-4">
            <Field>
              <FieldLabel htmlFor="codes-length" required>
                {m.discounts_random_part()}
              </FieldLabel>
              <NumberInput
                id="codes-length"
                max={16}
                min={6}
                onChange={(length) =>
                  onChange({ ...value, length: length ?? 0 })
                }
                required
                suffix={m.discounts_chars_unit()}
                value={value.length}
              />
            </Field>
            <UsesField
              onChange={(usageLimit) => onChange({ ...value, usageLimit })}
              value={value.usageLimit}
            />
          </div>
          <FieldDescription>
            {m.discounts_code_preview()}{" "}
            <code className="bg-muted rounded px-1 font-mono">
              {value.prefix}
              {"7Q2K9MXB".padEnd(16, "4").slice(0, value.length || 0)}
            </code>
          </FieldDescription>
        </>
      ) : (
        <div className="grid grid-cols-[repeat(auto-fit,minmax(9rem,1fr))] gap-4">
          <Field>
            <FieldLabel htmlFor="codes-code" required>
              {m.discounts_code()}
            </FieldLabel>
            <InputGroup>
              <InputGroupInput
                autoComplete="off"
                className="font-mono uppercase"
                id="codes-code"
                maxLength={32}
                name="codes-code"
                onChange={(e) =>
                  onChange({ ...value, code: codeText(e.target.value) })
                }
                placeholder={m.discounts_code_placeholder()}
                required
                spellCheck={false}
                value={value.code}
              />
            </InputGroup>
          </Field>
          <UsesField
            onChange={(usageLimit) => onChange({ ...value, usageLimit })}
            value={value.usageLimit}
          />
        </div>
      )}
    </FieldGroup>
  );
}

function UsesField({
  onChange,
  value,
}: {
  onChange: (usageLimit: number | undefined) => void;
  value: number | undefined;
}) {
  return (
    <Field>
      <FieldLabel htmlFor="codes-uses">
        {m.discounts_uses_per_code()}
      </FieldLabel>
      <NumberInput
        id="codes-uses"
        min={1}
        onChange={(uses) => onChange(uses ?? undefined)}
        placeholder={m.discounts_uses_unlimited()}
        suffix={m.discounts_uses_unit()}
        value={value ?? null}
      />
    </Field>
  );
}

function AddCodesDialog({
  discount,
  onSaved,
}: {
  discount: Discount;
  onSaved: (discount: Discount) => void;
}) {
  const { inDefault } = useLocales();
  const [open, setOpen] = useState(false);
  const [codes, setCodes] = useState<Codes>({ code: "" });
  const [pending, setPending] = useState(false);
  const submit = async () => {
    const invalid = codesError(codes);
    if (invalid) {
      toast.error(invalid);
      return;
    }
    setPending(true);
    try {
      const { data, error } = await api
        .discounts({ id: discount.id })
        .codes.post(codes);
      if (error) {
        toastProblem(error.value);
        return;
      }
      onSaved(data);
      toast.success(
        "code" in codes
          ? m.discounts_code_added({ code: codes.code })
          : m.discounts_codes_generated(plural(codes.count)),
      );
      if (!("code" in codes)) {
        const known = new Set(discount.codes.map(({ id }) => id));
        downloadCodes(
          inDefault(discount.name),
          data.codes.filter(({ id }) => !known.has(id)),
        );
      }
      setCodes({ code: "" });
      setOpen(false);
    } finally {
      setPending(false);
    }
  };
  return (
    <Dialog onOpenChange={setOpen} open={open}>
      <DialogTrigger
        render={<Button size="sm" type="button" variant="outline" />}
      >
        <PlusIcon data-icon="inline-start" />
        {m.discounts_add_codes()}
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{m.discounts_add_codes()}</DialogTitle>
          <DialogDescription>
            {m.discounts_add_codes_detail()}
          </DialogDescription>
        </DialogHeader>
        <CodesFields onChange={setCodes} value={codes} />
        <DialogFooter>
          <DialogClose render={<Button type="button" variant="outline" />}>
            {m.common_cancel()}
          </DialogClose>
          <Button disabled={pending} onClick={submit} type="button">
            {"code" in codes
              ? m.discounts_add_code()
              : m.discounts_generate({ shown: formatCount(codes.count || 0) })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CodesCard({
  discount,
  onSaved,
}: {
  discount: Discount;
  onSaved: (discount: Discount) => void;
}) {
  const { inDefault } = useLocales();
  const [deleting, setDeleting] = useState(false);
  const exportCodes = async () => {
    const codes = [...discount.codes];
    while (codes.length < discount.codeCount) {
      // biome-ignore lint/performance/noAwaitInLoops: each page starts after the last code of the previous one
      const { data, error } = await api
        .discounts({ id: discount.id })
        .codes.get({ query: { after: codes.at(-1)?.id } });
      if (error) {
        toastProblem(error.value);
        return;
      }
      if (!data.length) {
        break;
      }
      codes.push(...data);
    }
    downloadCodes(inDefault(discount.name), codes);
  };
  const remove = async (codeId: string, code: string) => {
    setDeleting(true);
    try {
      const { data, error } = await api
        .discounts({ id: discount.id })
        .codes({ codeId })
        .delete();
      if (error) {
        toastProblem(error.value);
        return;
      }
      onSaved(data);
      toast.success(m.discounts_code_deleted({ code }));
    } finally {
      setDeleting(false);
    }
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle>{m.discounts_codes()}</CardTitle>
        <CardDescription>{m.discounts_codes_note()}</CardDescription>
        <CardAction className="flex gap-1">
          {discount.codeCount > 1 ? (
            <Button
              onClick={exportCodes}
              size="sm"
              type="button"
              variant="ghost"
            >
              <DownloadIcon data-icon="inline-start" />
              {m.discounts_csv()}
            </Button>
          ) : null}
          <AddCodesDialog discount={discount} onSaved={onSaved} />
        </CardAction>
      </CardHeader>
      <CardContent>
        {discount.codes.length ? (
          <div className="max-h-96 overflow-y-auto rounded-lg border">
            <Table>
              <TableHeader className="bg-card sticky top-0">
                <TableRow className="hover:bg-transparent">
                  <TableHead className="pl-3">{m.discounts_code()}</TableHead>
                  <TableHead>{m.discounts_usage()}</TableHead>
                  <TableHead className="pr-3 text-right">
                    <span className="sr-only">{m.common_actions()}</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {discount.codes.map(({ id, code, used, usageLimit }) => (
                  <TableRow key={id}>
                    <TableCell className="pl-3">
                      <code className="bg-muted rounded px-1.5 py-0.5 font-mono text-xs">
                        {code}
                      </code>
                    </TableCell>
                    <TableCell>
                      <UsageMeter
                        label={m.discounts_usage_of({ name: code })}
                        limit={usageLimit}
                        used={used}
                      />
                    </TableCell>
                    <TableCell className="pr-3">
                      <div className="flex justify-end gap-1">
                        <Button
                          aria-label={m.common_copy({ value: code })}
                          onClick={async () => {
                            await navigator.clipboard.writeText(code);
                            toast.success(m.discounts_code_copied({ code }));
                          }}
                          size="icon-sm"
                          title={m.settings_copy()}
                          type="button"
                          variant="ghost"
                        >
                          <CopyIcon />
                        </Button>
                        <Button
                          aria-label={m.discounts_delete_code({ code })}
                          className="text-muted-foreground hover:text-destructive"
                          disabled={used > 0 || deleting}
                          onClick={() => remove(id, code)}
                          size="icon-sm"
                          title={
                            used ? m.discounts_code_used() : m.common_delete()
                          }
                          type="button"
                          variant="ghost"
                        >
                          <Trash2Icon />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {discount.codes.length < discount.codeCount ? (
              <p className="text-muted-foreground border-t px-3 py-2 text-xs">
                {m.discounts_codes_shown({
                  loaded: formatCount(discount.codes.length),
                  total: formatCount(discount.codeCount),
                })}
              </p>
            ) : null}
          </div>
        ) : (
          <p className="text-muted-foreground text-sm">
            {m.discounts_codes_none()}
          </p>
        )}
      </CardContent>
    </Card>
  );
}

function SavedCodes({
  discount,
  onSaved,
}: {
  discount: Discount;
  onSaved: (discount: Discount) => void;
}) {
  if (!discount.automatic) {
    return <CodesCard discount={discount} onSaved={onSaved} />;
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle>{m.discounts_automatic()}</CardTitle>
        <CardDescription>{m.discounts_automatic_note()}</CardDescription>
      </CardHeader>
    </Card>
  );
}

function TargetPicker({
  label,
  onPick,
  picked,
}: {
  label: string;
  onPick: (target: Found) => void;
  picked: Found[];
}) {
  const [text, setText] = useState("");
  const [found, setFound] = useState<{
    q: string;
    items: Found[];
    status: keyof typeof SEARCH_EMPTY;
  }>({ q: "", items: [], status: "done" });
  const request = useRef(0);
  const search = async (next: string) => {
    setText(next);
    request.current += 1;
    const id = request.current;
    const q = next.trim();
    if (!q) {
      setFound({ q: "", items: [], status: "done" });
      return;
    }
    setFound({ q: next, items: [], status: "searching" });
    const { data, error } = await api.discounts.targets.get({ query: { q } });
    if (id !== request.current) {
      return;
    }
    if (error) {
      toastProblem(error.value);
      setFound((current) => ({ ...current, status: "failed" }));
      return;
    }
    setFound({ q: next, items: data, status: "done" });
  };
  const emptyMessage = text.trim()
    ? SEARCH_EMPTY[found.status]()
    : m.discounts_search_hint();
  const items = found.items.filter(
    (item) =>
      !picked.some(({ type, id }) => type === item.type && id === item.id),
  );
  return (
    <Combobox
      filter={null}
      inputValue={text}
      items={found.q === text ? items : []}
      itemToStringLabel={(target: Found) => target.name}
      onInputValueChange={search}
      onValueChange={(target: Found | null) => {
        if (target) {
          onPick(target);
          setText("");
          setFound({ q: "", items: [], status: "done" });
        }
      }}
      value={null}
    >
      <ComboboxInput
        aria-label={label}
        placeholder={m.discounts_targets_placeholder()}
      />
      <ComboboxContent>
        <ComboboxEmpty>{emptyMessage}</ComboboxEmpty>
        <ComboboxList>
          {(target: Found) => (
            <ComboboxItem key={`${target.type}:${target.id}`} value={target}>
              <span className="grid min-w-0">
                <span className="truncate first-letter:uppercase">
                  {target.name}
                </span>
                <span className="text-muted-foreground truncate text-xs">
                  {TARGET_TYPES.find(([type]) => type === target.type)?.[1]()}
                  {target.detail ? ` · ${target.detail}` : ""}
                </span>
              </span>
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}

function TargetChips({
  onChange,
  value,
}: {
  onChange: (targets: Found[]) => void;
  value: Found[];
}) {
  return (
    <div className="grid gap-3">
      {TARGET_TYPES.map(([type, titleOf]) => {
        const title = titleOf();
        const group = value.filter((target) => target.type === type);
        return group.length ? (
          <div className="grid gap-1.5" key={type}>
            <p className="text-muted-foreground text-xs font-medium tracking-wide uppercase">
              {title}
            </p>
            <ul aria-label={title} className="flex flex-wrap gap-1.5">
              {group.map((target) => (
                <li
                  className="bg-card inline-flex max-w-full items-center gap-1.5 rounded-full border py-0.5 pr-0.5 pl-2.5 text-sm"
                  key={target.id}
                >
                  <span className="truncate first-letter:uppercase">
                    {target.name}
                  </span>
                  {target.detail ? (
                    <span className="text-muted-foreground truncate text-xs">
                      {target.detail}
                    </span>
                  ) : null}
                  <Button
                    aria-label={m.discounts_remove_target({
                      name: target.name,
                    })}
                    className="text-muted-foreground hover:text-destructive size-6 rounded-full"
                    onClick={() =>
                      onChange(
                        value.filter(
                          (other) =>
                            !(other.type === type && other.id === target.id),
                        ),
                      )
                    }
                    size="icon-sm"
                    type="button"
                    variant="ghost"
                  >
                    <XIcon />
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        ) : null;
      })}
    </div>
  );
}

function ChoiceGroup<Key extends string>({
  label,
  onChange,
  options,
  value,
}: {
  label: string;
  onChange: (value: Key) => void;
  options: readonly (readonly [Key, () => string, (() => string)?])[];
  value: Key;
}) {
  return (
    <ToggleGroup
      aria-label={label}
      className="grid w-full grid-cols-[repeat(auto-fit,minmax(9rem,1fr))] items-stretch"
      onValueChange={([next]) => {
        const picked = options.find(([key]) => key === next);
        if (picked) {
          onChange(picked[0]);
        }
      }}
      spacing={1.5}
      value={[value]}
    >
      {options.map(([key, text, hint]) => (
        <ToggleGroupItem
          className="data-pressed:ring-primary ring-border h-auto flex-col items-start gap-0 rounded-lg! px-3 py-2 text-left whitespace-normal ring-1 data-pressed:bg-transparent data-pressed:ring-2"
          key={key}
          value={key}
        >
          <span className="font-medium">{text()}</span>
          {hint ? (
            <span className="text-muted-foreground text-xs font-normal">
              {hint()}
            </span>
          ) : null}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

function PerformanceCard({ discount }: { discount: Discount }) {
  const { stats } = discount;
  return (
    <Card>
      <CardHeader>
        <CardTitle>{m.discounts_performance()}</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-3">
        <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1.5 text-sm tabular-nums">
          <dt className="text-muted-foreground">{m.common_nav_orders()}</dt>
          <dd className="text-right">{formatCount(stats.orders)}</dd>
          <dt className="text-muted-foreground">
            {m.discounts_pending_checkouts()}
          </dt>
          <dd className="text-right">{formatCount(stats.pending)}</dd>
          <dt className="text-muted-foreground">{m.discounts_given()}</dt>
          <dd className="text-right">{formatAmounts(stats.discountGiven)}</dd>
          <dt className="text-muted-foreground">{m.discounts_revenue()}</dt>
          <dd className="text-right">{formatAmounts(stats.revenue)}</dd>
        </dl>
        <Link
          className="text-sm font-medium underline-offset-2 hover:underline"
          search={{ discountId: discount.id }}
          to="/orders"
        >
          {m.discounts_view_orders()}
        </Link>
      </CardContent>
    </Card>
  );
}

function DeleteCard({ discount }: { discount: Discount }) {
  const navigate = useNavigate();
  const { inDefault } = useLocales();
  return (
    <Card className="ring-destructive/25">
      <CardHeader>
        <CardTitle>{m.discounts_delete()}</CardTitle>
        <CardDescription>{m.discounts_delete_note()}</CardDescription>
      </CardHeader>
      <CardContent>
        <ConfirmDelete
          action={m.discounts_delete()}
          description={m.discounts_delete_detail()}
          name={inDefault(discount.name)}
          onConfirm={async () => {
            const { error } = await api.discounts({ id: discount.id }).delete();
            if (error) {
              toastProblem(error.value);
              return;
            }
            toast.success(m.discounts_deleted());
            await navigate({ to: "/discounts", replace: true });
          }}
          size="sm"
        />
      </CardContent>
    </Card>
  );
}

type Label = (text: string, ...fields: (keyof Fields)[]) => ReactNode;

function useDiscountForm(
  fields: Fields,
  submit: (value: Fields, formApi: AnyFormApi) => Promise<void>,
  onSubmitInvalid: typeof focusFirstError,
) {
  return useAppForm({
    defaultValues: fields,
    onSubmitInvalid,
    onSubmit: ({ value, formApi }) => submit(value, formApi),
  });
}

type DiscountForm = ReturnType<typeof useDiscountForm>;

const centsOf = (amount: number | null) =>
  amount === null ? null : Math.round(amount * 100);

const moneyPlaceholder = (
  kind: Fields["kind"],
  field: "minSubtotal" | "value",
  amounts: DraftAmount[],
  index: number,
) => {
  if (field === "value") {
    const example = index === 0 ? VALUE_EXAMPLES[kind] : undefined;
    return example ? formatAmount(example) : m.discounts_not_offered();
  }
  return !DiscountModel.hasValue(kind) && limitsCurrencies(amounts)
    ? m.discounts_not_offered()
    : formatAmount(0);
};

function MoneyInputs({
  amounts,
  field,
  invalid,
  kind,
  onChange,
  shown,
  title,
}: {
  amounts: DraftAmount[];
  field: "minSubtotal" | "value";
  invalid: boolean;
  kind: Fields["kind"];
  onChange: (amounts: DraftAmount[]) => void;
  shown: ReturnType<typeof shownCurrencies>;
  title: string;
}) {
  const wrong = amounts.find((amount) => amountBreak(kind, amount))?.currency;
  const focused =
    invalid && (field === "value" || !DiscountModel.hasValue(kind))
      ? (wrong ?? shown[0])
      : undefined;
  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(7rem,1fr))] gap-2">
      {shown.map((code, index) => {
        const cents =
          amounts.find(({ currency }) => currency === code)?.[field] ?? null;
        const id = `${field}-${code}`;
        return (
          <NumberInput
            aria-label={
              shown.length > 1
                ? m.discounts_money_in({ currency: code, title })
                : undefined
            }
            id={index === 0 ? field : id}
            invalid={invalid && (wrong ? wrong === code : field === "value")}
            key={code}
            max={MAX_PRICE / 100}
            min={field === "value" ? 0.01 : 0}
            name={code === focused ? "amounts" : id}
            onChange={(next) =>
              onChange(withAmount(amounts, code, { [field]: centsOf(next) }))
            }
            placeholder={moneyPlaceholder(kind, field, amounts, index)}
            step={0.01}
            suffix={currencySign(code)}
            value={cents === null ? null : cents / 100}
          />
        );
      })}
    </div>
  );
}

function ValueFields({
  form,
  kind,
  label,
  shown,
}: {
  form: DiscountForm;
  kind: Fields["kind"];
  label: Label;
  shown: ReturnType<typeof shownCurrencies>;
}) {
  return (
    <form.Field
      name="amounts"
      validators={{ onSubmit: ({ value }) => amountsError(kind, value) }}
    >
      {(amounts) => {
        const money = {
          amounts: amounts.state.value,
          invalid: !amounts.state.meta.isValid,
          kind,
          onChange: amounts.handleChange,
          shown,
        };
        return (
          <div className="grid gap-4 @md/field-group:grid-cols-2">
            {DiscountModel.hasValue(kind) ? (
              <Field data-invalid={money.invalid}>
                <FieldLabel htmlFor="value" required>
                  {label(
                    kind === "FIXED_PRICE"
                      ? m.discounts_group_price_label()
                      : m.discounts_value(),
                    "amounts",
                  )}
                </FieldLabel>
                <MoneyInputs
                  {...money}
                  field="value"
                  title={m.discounts_value()}
                />
                <FieldErrors errors={amounts.state.meta.errors} />
              </Field>
            ) : null}
            {kind === "PERCENT" || kind === "BUY_GET" ? (
              <form.Field
                name="percent"
                validators={{
                  onSubmit: ({ value }) =>
                    value !== null && value >= 1 && value <= 100
                      ? undefined
                      : m.discounts_percent_range(),
                }}
              >
                {(field) => (
                  <Field data-invalid={!field.state.meta.isValid}>
                    <FieldLabel htmlFor="percent" required>
                      {label(
                        kind === "BUY_GET"
                          ? m.discounts_percent_offered()
                          : m.discounts_value(),
                        "percent",
                      )}
                    </FieldLabel>
                    <NumberInput
                      id="percent"
                      invalid={!field.state.meta.isValid}
                      max={100}
                      min={1}
                      onChange={field.handleChange}
                      placeholder="10"
                      required
                      suffix="%"
                      value={field.state.value}
                    />
                    <FieldErrors errors={field.state.meta.errors} />
                  </Field>
                )}
              </form.Field>
            ) : null}
            <form.Field
              name="minQuantity"
              validators={{
                onSubmit: ({ value }) =>
                  quantityError(value, kind === "FIXED_PRICE" ? 2 : 1),
              }}
            >
              {(field) => (
                <Field data-invalid={!field.state.meta.isValid}>
                  <FieldLabel htmlFor="minQuantity" required>
                    {label(QUANTITY_LABELS[kind](), "minQuantity")}
                  </FieldLabel>
                  <NumberInput
                    id="minQuantity"
                    invalid={!field.state.meta.isValid}
                    max={100}
                    min={kind === "FIXED_PRICE" ? 2 : 1}
                    onChange={(next) => field.handleChange(next ?? 0)}
                    required
                    suffix={m.discounts_items_unit()}
                    value={field.state.value}
                  />
                  <FieldErrors errors={field.state.meta.errors} />
                </Field>
              )}
            </form.Field>
            {kind === "BUY_GET" ? (
              <form.Field
                name="getQuantity"
                validators={{
                  onSubmit: ({ value }) => quantityError(value, 1),
                }}
              >
                {(field) => (
                  <Field data-invalid={!field.state.meta.isValid}>
                    <FieldLabel htmlFor="getQuantity" required>
                      {label(m.discounts_offered_items(), "getQuantity")}
                    </FieldLabel>
                    <NumberInput
                      id="getQuantity"
                      invalid={!field.state.meta.isValid}
                      max={100}
                      min={1}
                      onChange={field.handleChange}
                      required
                      suffix={m.discounts_items_unit()}
                      value={field.state.value}
                    />
                    <FieldErrors errors={field.state.meta.errors} />
                  </Field>
                )}
              </form.Field>
            ) : null}
            <Field>
              <FieldLabel htmlFor="minSubtotal">
                {label(m.discounts_min_subtotal(), "amounts")}
              </FieldLabel>
              <MoneyInputs
                {...money}
                field="minSubtotal"
                title={m.discounts_min_subtotal()}
              />
              {DiscountModel.hasValue(kind) ? null : (
                <FieldErrors errors={amounts.state.meta.errors} />
              )}
            </Field>
          </div>
        );
      }}
    </form.Field>
  );
}

function StoresField({
  form,
  label,
  stores,
}: {
  form: DiscountForm;
  label: Label;
  stores: Store[];
}) {
  return (
    <form.Field
      name="storeIds"
      validators={{
        onSubmit: ({ value }) =>
          value?.length === 0 ? m.discounts_store_missing() : undefined,
      }}
    >
      {({ state, handleChange }) =>
        stores.length > 1 || state.value ? (
          <Field data-invalid={!state.meta.isValid}>
            <FieldLabel>
              {label(m.discounts_applies_in(), "storeIds")}
            </FieldLabel>
            <ChoiceGroup
              label={m.discounts_applies_in()}
              onChange={(scope) =>
                handleChange(
                  scope === "all"
                    ? null
                    : stores.slice(0, MAX_PRICED_STORES).map(({ id }) => id),
                )
              }
              options={SCOPES}
              value={state.value ? "some" : "all"}
            />
            {state.value ? (
              <div className="flex flex-wrap gap-x-5 gap-y-2">
                {stores.map(({ id, name, currency }) => (
                  <label className="flex items-center gap-2 text-sm" key={id}>
                    <Checkbox
                      checked={state.value?.includes(id)}
                      name="storeIds"
                      onCheckedChange={(checked) =>
                        handleChange(
                          stores
                            .map((store) => store.id)
                            .filter((other) =>
                              other === id
                                ? checked
                                : state.value?.includes(other),
                            ),
                        )
                      }
                    />
                    {name}
                    <span className="text-muted-foreground text-xs">
                      {currency}
                    </span>
                  </label>
                ))}
              </div>
            ) : null}
            <FieldErrors errors={state.meta.errors} />
          </Field>
        ) : null
      }
    </form.Field>
  );
}

async function createDiscount(
  value: Fields,
  { startsAt, ...rule }: ReturnType<typeof ruleOf>,
  inDefault: (text: Texts<string>) => string,
) {
  const codes = value.automatic ? undefined : value.codes;
  const { data, error } = await api.discounts.post({
    ...rule,
    automatic: value.automatic,
    translations: translationsOf(value.name),
    ...(value.startsAt ? { startsAt } : {}),
    ...(codes ? { codes } : {}),
  });
  if (error) {
    toast.error(problemMessage(error.value));
    return;
  }
  toast.success(m.discounts_created());
  if (codes && "count" in codes) {
    downloadCodes(inDefault(data.name), data.codes);
  }
  return data;
}

function FieldErrors({ errors }: { errors: unknown[] }) {
  return errors.length ? (
    <FieldDescription className="text-destructive">
      {errors.join(", ")}
    </FieldDescription>
  ) : null;
}

export function DiscountEditor({ discount }: { discount?: Discount }) {
  const navigate = useNavigate();
  const [saved, setSaved] = useState(discount);
  const [base, setBase] = useState(discount);
  const { draftOf, inDefault, locale, locales, withText } = useLocales();
  const { shown, setShown, showFirstError } = useShownLanguage();
  const stores = useStores();
  const names: Names = (texts) => draftOf("", texts);
  const [blank] = useState(() => fieldsOf(names));

  const form = useDiscountForm(
    saved ? fieldsOf(names, saved) : blank,
    async (value, formApi) => {
      const rule = ruleOf(value, base);
      if (base) {
        const edits = nameEdits(base.name, value.name);
        const { data, error } = await api
          .discounts({ id: base.id })
          .patch(
            { ...rule, ...(hasEdits(edits) && { translations: edits }) },
            { headers: { "x-version": base.version } },
          );
        if (error) {
          toast.error(problemMessage(error.value));
          return;
        }
        setSaved(data);
        setBase(data);
        const current = formApi.state.values as Fields;
        formApi.reset(fieldsOf(names, data));
        for (const field of Object.keys(value) as (keyof Fields)[]) {
          if (current[field] !== value[field]) {
            formApi.setFieldValue(field, current[field]);
          }
        }
        toast.success(m.discounts_saved());
        return;
      }
      const data = await createDiscount(value, rule, inDefault);
      if (!data) {
        return;
      }
      await navigate({
        to: "/discounts/:id",
        params: { id: data.id },
        replace: true,
      });
    },
    showFirstError,
  );
  useLatest(form, saved, discount, (loaded) => {
    setSaved(loaded);
    setBase(loaded);
    form.reset(fieldsOf(names, loaded));
  });

  const toForm = useCallback(
    (fields: Partial<UnwrapSchema<typeof newFields>>) =>
      fields.kind &&
      !fields.amounts &&
      fields.kind !== form.getFieldValue("kind")
        ? { ...fields, amounts: withoutValues(form.getFieldValue("amounts")) }
        : fields,
    [form],
  );
  const aiFilled = useChatForm(form, {
    name: "fill_discount_form",
    starter: DISCOUNT_STARTER,
    description:
      "Fill the discount form open in the dashboard. It does not save: the user reviews and saves it. automatic: applies without a code (codes is then ignored). kind PERCENT takes percent 1 to 100; AMOUNT takes a value, and FIXED_PRICE the price of each group of minQuantity items (2 or more), per currency in amounts; FREE_SHIPPING takes neither and always adds to the other promotions, whatever combinable says; minQuantity is the number of eligible items needed. kind BUY_GET: percent off (100 = free) getQuantity GET items for every minQuantity items bought: its BUY targets with appliesTo ITEMS, any item with appliesTo ORDER; it needs GET targets; gift: true adds its single GET variant to the cart, with percent 100. amounts is the whole list, one entry per currency the stores sell in (list_stores), in cents: value, for AMOUNT and FIXED_PRICE only, and minSubtotal, the eligible items needed, not the whole cart, 0 for none. Never convert or guess an amount: ask for the missing currencies. storeIds: the only stores that offer it, null for every store, new ones included. targets only with appliesTo ITEMS, except the GET targets of a BUY_GET; FIXED_PRICE is always ITEMS. codes exists only on a new discount.",
    schema: saved ? savedFields : newFields,
    clears: CHAT_CLEARS,
    toForm,
  });
  const label = (text: string, ...fields: (keyof Fields)[]) => (
    <>
      {text}
      <AiFilled when={fields.some((field) => aiFilled.has(field))} />
    </>
  );

  return (
    <form
      {...submitOnce(form)}
      className="mx-auto grid w-full max-w-6xl items-start gap-6 pb-20 @3xl/main:grid-cols-[minmax(0,1fr)_20rem]"
      noValidate
    >
      <div className="flex flex-wrap items-center gap-3 @3xl/main:col-span-2">
        <h1 className="text-2xl font-semibold tracking-tight">
          {saved ? inDefault(saved.name) : m.discounts_new()}
        </h1>
        {saved ? <StateBadge state={saved.state} /> : null}
      </div>

      <div className="grid gap-6">
        <Card>
          <CardHeader>
            <CardTitle>{m.discounts_details()}</CardTitle>
            <CardDescription>{m.discounts_details_note()}</CardDescription>
          </CardHeader>
          <CardContent>
            <FieldGroup>
              <RequiredNote />
              <form.Subscribe selector={(state) => state.fieldMeta}>
                {(fieldMeta) => (
                  <LanguageSwitch
                    fieldMeta={fieldMeta}
                    onChange={setShown}
                    value={shown}
                  />
                )}
              </form.Subscribe>
              {locales.map((language) => (
                <form.AppField
                  key={language.code}
                  name={`name.${language.code}`}
                  validators={{
                    onSubmit: ({ value }) =>
                      !language.enabled || value?.trim()
                        ? undefined
                        : m.discounts_name_missing(),
                  }}
                >
                  {(field) => (
                    <div hidden={language.code !== shown} lang={language.code}>
                      <field.TextField
                        autoComplete="off"
                        label={label(m.common_name(), "name")}
                        maxLength={100}
                        onChange={(e) =>
                          form.setFieldValue("name", (texts) =>
                            withText(texts, language.code, e.target.value),
                          )
                        }
                        placeholder={
                          language.code === locale
                            ? m.discounts_name_placeholder()
                            : form.getFieldValue("name")[locale]
                        }
                        required={language.enabled}
                        value={field.state.value ?? ""}
                      />
                    </div>
                  )}
                </form.AppField>
              ))}
              {saved ? null : (
                <form.Field name="automatic">
                  {(field) => (
                    <Field>
                      <FieldLabel>
                        {label(m.discounts_applies(), "automatic")}
                      </FieldLabel>
                      <ChoiceGroup
                        label={m.discounts_applies()}
                        onChange={(trigger) =>
                          field.handleChange(trigger === "automatic")
                        }
                        options={TRIGGERS}
                        value={field.state.value ? "automatic" : "code"}
                      />
                    </Field>
                  )}
                </form.Field>
              )}
              <form.Field name="kind">
                {(field) => (
                  <Field>
                    <FieldLabel>{label(m.discounts_type(), "kind")}</FieldLabel>
                    <ChoiceGroup
                      label={m.discounts_type()}
                      onChange={(kind) => {
                        field.handleChange(kind);
                        form.setFieldValue(
                          "percent",
                          kind === "BUY_GET" ? 100 : null,
                        );
                        form.setFieldValue("amounts", withoutValues);
                        form.setFieldValue(
                          "getQuantity",
                          kind === "BUY_GET" ? 1 : null,
                        );
                        form.setFieldValue(
                          "minQuantity",
                          kind === "FIXED_PRICE" ? 3 : 1,
                        );
                        if (kind !== "BUY_GET") {
                          form.setFieldValue("targets", (targets) =>
                            targets.filter(({ role }) => role === "BUY"),
                          );
                        }
                      }}
                      options={KINDS}
                      value={field.state.value}
                    />
                  </Field>
                )}
              </form.Field>
              <StoresField form={form} label={label} stores={stores} />
              <form.Subscribe
                selector={({ values: { kind, amounts, storeIds } }) => ({
                  kind,
                  currencies: shownCurrencies({ amounts, storeIds }, stores),
                })}
              >
                {({ kind, currencies }) => (
                  <ValueFields
                    form={form}
                    kind={kind}
                    label={label}
                    shown={currencies}
                  />
                )}
              </form.Subscribe>
              <form.Subscribe selector={(state) => state.values.kind}>
                {(kind) =>
                  kind === "BUY_GET" ? (
                    <form.AppField
                      listeners={{
                        onChange: ({ value }) => {
                          if (value) {
                            form.setFieldValue("percent", 100);
                          }
                        },
                      }}
                      name="gift"
                    >
                      {(field) => (
                        <field.CheckboxField
                          label={label(m.discounts_gift(), "gift")}
                        />
                      )}
                    </form.AppField>
                  ) : null
                }
              </form.Subscribe>
              <form.Subscribe selector={(state) => state.values.kind}>
                {(kind) =>
                  kind === "FREE_SHIPPING" ? (
                    <p className="text-muted-foreground text-sm">
                      {m.discounts_shipping_adds()}
                    </p>
                  ) : (
                    <form.AppField name="combinable">
                      {(field) => (
                        <field.CheckboxField
                          label={label(m.discounts_combinable(), "combinable")}
                        />
                      )}
                    </form.AppField>
                  )
                }
              </form.Subscribe>
              <form.Subscribe selector={(state) => state.values.automatic}>
                {(automatic) => (
                  <form.AppField name="oncePerCustomer">
                    {(field) => (
                      <field.CheckboxField
                        label={label(
                          automatic
                            ? m.discounts_once_automatic()
                            : m.discounts_once_code(),
                          "oncePerCustomer",
                        )}
                      />
                    )}
                  </form.AppField>
                )}
              </form.Subscribe>
            </FieldGroup>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center">
              {label(m.discounts_applies_to(), "appliesTo", "targets")}
            </CardTitle>
            <CardDescription>{m.discounts_targets_note()}</CardDescription>
          </CardHeader>
          <CardContent>
            <FieldGroup>
              <form.Subscribe
                selector={(state) =>
                  itemsOnly(state.values) ? null : state.values.kind
                }
              >
                {(kind) =>
                  kind === null ? null : (
                    <form.Field name="appliesTo">
                      {(field) => (
                        <ChoiceGroup
                          label={
                            kind === "BUY_GET"
                              ? m.discounts_role_buy()
                              : m.discounts_applies_to()
                          }
                          onChange={field.handleChange}
                          options={[
                            [
                              "ORDER",
                              kind === "BUY_GET"
                                ? m.discounts_buys_any
                                : m.discounts_whole_order,
                            ],
                            [
                              "ITEMS",
                              kind === "BUY_GET"
                                ? m.discounts_buys_specific
                                : m.discounts_specific_items,
                            ],
                          ]}
                          value={field.state.value}
                        />
                      )}
                    </form.Field>
                  )
                }
              </form.Subscribe>
              <form.Subscribe selector={(state) => scopeOf(state.values)}>
                {(scope) =>
                  scope === "ORDER" ? null : (
                    <form.Field
                      name="targets"
                      validators={{
                        onSubmit: ({ value }) => {
                          const has = (role: DiscountModel.targetRole) =>
                            value.some((target) => target.role === role);
                          if (scope !== "ITEMS" && !has("GET")) {
                            return m.discounts_need_offered();
                          }
                          if (scope !== "GET_ONLY" && !has("BUY")) {
                            return scope === "BUY_GET"
                              ? m.discounts_need_bought()
                              : m.discounts_need_target();
                          }
                        },
                      }}
                    >
                      {(field) => (
                        <Field data-invalid={!field.state.meta.isValid}>
                          {rolesOf(scope).map(([role, title, addTo, hint]) => {
                            const own = field.state.value.filter(
                              (target) => target.role === role,
                            );
                            const others = field.state.value.filter(
                              (target) => target.role !== role,
                            );
                            return (
                              <div className="grid gap-3" key={role}>
                                {scope === "ITEMS" ? null : (
                                  <FieldLabel>{title()}</FieldLabel>
                                )}
                                <TargetPicker
                                  label={
                                    scope === "ITEMS"
                                      ? m.discounts_add_target()
                                      : addTo()
                                  }
                                  onPick={(target) =>
                                    field.handleChange([
                                      ...field.state.value,
                                      { ...target, role },
                                    ])
                                  }
                                  picked={own}
                                />
                                <TargetChips
                                  onChange={(targets) =>
                                    field.handleChange([
                                      ...others,
                                      ...targets.map((target) => ({
                                        ...target,
                                        role,
                                      })),
                                    ])
                                  }
                                  value={own}
                                />
                                {hint ? (
                                  <FieldDescription>{hint()}</FieldDescription>
                                ) : null}
                              </div>
                            );
                          })}
                          {field.state.meta.isValid ? null : (
                            <FieldDescription className="text-destructive">
                              {field.state.meta.errors.join(", ")}
                            </FieldDescription>
                          )}
                          {saved?.appliesTo === "ITEMS" ? (
                            <FieldDescription className="border-t border-dashed pt-3 tabular-nums">
                              {reachText(saved, field.state.value)}
                            </FieldDescription>
                          ) : null}
                        </Field>
                      )}
                    </form.Field>
                  )
                }
              </form.Subscribe>
            </FieldGroup>
          </CardContent>
        </Card>

        {saved ? (
          <SavedCodes discount={saved} onSaved={setSaved} />
        ) : (
          <form.Subscribe selector={(state) => state.values.automatic}>
            {(automatic) =>
              automatic ? null : (
                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center">
                      {label(m.discounts_codes(), "codes")}
                    </CardTitle>
                    <CardDescription>
                      {m.discounts_codes_new_note()}
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <form.Field
                      name="codes"
                      validators={{
                        onSubmit: ({ value }) => codesError(value),
                      }}
                    >
                      {(field) => (
                        <Field data-invalid={!field.state.meta.isValid}>
                          <CodesFields
                            onChange={field.handleChange}
                            value={field.state.value}
                          />
                          {field.state.meta.isValid ? null : (
                            <FieldDescription className="text-destructive">
                              {field.state.meta.errors.join(", ")}
                            </FieldDescription>
                          )}
                        </Field>
                      )}
                    </form.Field>
                  </CardContent>
                </Card>
              )
            }
          </form.Subscribe>
        )}
      </div>

      <aside className="grid gap-6 @3xl/main:sticky @3xl/main:top-16">
        <Card>
          <CardHeader>
            <CardTitle>{m.common_status()}</CardTitle>
            <CardDescription>{m.discounts_dates_note()}</CardDescription>
          </CardHeader>
          <CardContent>
            <FieldGroup>
              <form.AppField name="active">
                {(field) => (
                  <field.CheckboxField
                    label={label(m.discounts_active(), "active")}
                  />
                )}
              </form.AppField>
              {DATES.map(([key, title, empty, defaultTime, presets]) => (
                <form.Field
                  key={key}
                  name={key}
                  validators={{
                    onSubmit: ({ value }) => {
                      if (!value) {
                        return;
                      }
                      if (Number.isNaN(Date.parse(`${value}Z`))) {
                        return m.discounts_date_invalid();
                      }
                      return toShopInput(fromShopInput(value)) === value
                        ? undefined
                        : m.discounts_date_skipped();
                    },
                  }}
                >
                  {(field) => (
                    <Field data-invalid={!field.state.meta.isValid}>
                      <FieldLabel htmlFor={key}>
                        {label(title(), key)}
                      </FieldLabel>
                      <ShopDateTime
                        defaultTime={defaultTime}
                        id={key}
                        invalid={!field.state.meta.isValid}
                        onChange={field.handleChange}
                        presets={presets}
                        value={field.state.value}
                      />
                      {field.state.value ? null : (
                        <FieldDescription>{empty()}</FieldDescription>
                      )}
                      {field.state.meta.isValid ? null : (
                        <FieldDescription className="text-destructive">
                          {field.state.meta.errors.join(", ")}
                        </FieldDescription>
                      )}
                    </Field>
                  )}
                </form.Field>
              ))}
            </FieldGroup>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{m.discounts_summary()}</CardTitle>
          </CardHeader>
          <CardContent>
            <form.Subscribe selector={(state) => state.values}>
              {(values) => (
                <div className="grid gap-2">
                  <p className="text-sm leading-relaxed first-letter:uppercase">
                    {`${summaryOf(values, stores)}.`}
                  </p>
                  <MissingCurrencies
                    discount={{
                      amounts: sentAmounts(values.kind, values.amounts),
                      storeIds: values.storeIds,
                    }}
                  />
                </div>
              )}
            </form.Subscribe>
          </CardContent>
        </Card>

        {saved ? <PerformanceCard discount={saved} /> : null}

        {saved ? <DeleteCard discount={saved} /> : null}
      </aside>

      <form.Subscribe selector={(state) => state.isDefaultValue}>
        {(isDefault) =>
          saved && isDefault ? null : (
            <UnsavedBar
              creating={
                saved
                  ? undefined
                  : {
                      action: m.discounts_create(),
                      title: m.discounts_new_bar(),
                    }
              }
              onDiscard={isDefault ? undefined : () => form.reset()}
            />
          )
        }
      </form.Subscribe>
    </form>
  );
}
