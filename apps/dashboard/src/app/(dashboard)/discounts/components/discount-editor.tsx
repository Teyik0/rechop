import * as DiscountModel from "@rechop/server/modules/discounts/model";
import { localized } from "@rechop/server/modules/locales/model";
import { SHOP_TIME_ZONE } from "@rechop/server/modules/orders/model";
import {
  MAX_PRICE,
  MAX_PRICED_STORES,
} from "@rechop/server/modules/price-lists/constants";
import { Button } from "@rechop/ui/components/button";
import { Calendar } from "@rechop/ui/components/calendar";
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
import { Link, useNavigate } from "@teyik0/furin/link";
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

import { AiFilled, useChatForm } from "../../../../components/chat";
import { ConfirmDelete } from "../../../../components/confirm-delete";
import { toastProblem } from "../../../../components/toaster";
import { UnsavedBar } from "../../../../components/unsaved-bar";
import { api } from "../../../../lib/api";
import {
  currencySign,
  formatAmounts,
  formatCount,
  formatDateTime,
  formatList,
  fromShopInput,
  toShopInput,
} from "../../../../lib/format";
import type { Texts } from "../../../../lib/locales";
import {
  hasEdits,
  LanguageSwitch,
  nameEdits,
  translationsOf,
  useLocales,
  useShownLanguage,
} from "../../../../lib/locales";
import type { Store } from "../../../../lib/stores";
import { useStores } from "../../../../lib/stores";
import { useLatest } from "../../../../lib/use-latest";
import { m } from "../../../../paraglide/messages";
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
  ["PERCENT", "Percentage", "−x % on eligible items"],
  ["AMOUNT", "Fixed amount", "split across items"],
  ["FIXED_PRICE", "Fixed price", "n items for one price"],
  ["BUY_GET", "Buy X Get Y", "buy some, get some"],
  ["FREE_SHIPPING", "Free shipping", "shipping set to 0"],
] as const;

const SCOPES = [
  ["all", "All stores", "new ones included"],
  ["some", "Some stores", "only the ones you pick"],
] as const;

const TRIGGERS = [
  ["code", "With a code", "customers type it at checkout"],
  ["automatic", "Automatic", "applies by itself in the cart"],
] as const;

const ROLES = [
  ["BUY", "Customer Buys", ""],
  [
    "GET",
    "Customer Gets",
    "As a gift, its single variant is added to the cart once per order. Otherwise the cheapest eligible items of the cart are taken off.",
  ],
] as const;

const TARGET_TYPES = [
  ["product", "Products", "productId"],
  ["variant", "Variants", "variantId"],
  ["category", "Categories", "categoryId"],
  ["collection", "Collections", "collectionId"],
  ["inventory", "Stocks", "inventoryId"],
] as const;

const VALUE_PLACEHOLDERS: Partial<Record<DiscountModel.discountKind, string>> =
  { AMOUNT: "5.00", FIXED_PRICE: "20.00" };

const shopDayAfter = (days: number) => {
  const day = new Date(`${toShopInput(new Date()).slice(0, 10)}T00:00Z`);
  day.setUTCDate(day.getUTCDate() + days);
  return day.toISOString().slice(0, 10);
};

const DATES = [
  [
    "startsAt",
    "Starts",
    "Empty: starts once created.",
    "00:00",
    [
      ["Now", () => toShopInput(new Date())],
      ["Tomorrow", () => `${shopDayAfter(1)}T00:00`],
      ["In a week", () => `${shopDayAfter(7)}T00:00`],
    ],
  ],
  [
    "endsAt",
    "Ends",
    "Empty: no end date.",
    "23:59",
    [
      ["In a week", () => `${shopDayAfter(7)}T23:59`],
      ["In 30 days", () => `${shopDayAfter(30)}T23:59`],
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
  PERCENT: "Minimum Eligible Items",
  AMOUNT: "Minimum Eligible Items",
  FREE_SHIPPING: "Minimum Eligible Items",
  FIXED_PRICE: "Items per Group",
  BUY_GET: "Items Bought",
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
    : `From ${least} to 100 items`;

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
    return "Save to update the eligible variants.";
  }
  const { variants, products } = saved.reach;
  return products === null
    ? `Eligible now: more than ${targetCount("variant", DiscountModel.REACH_CAP)}.`
    : `Eligible now: ${targetCount("variant", variants)} across ${targetCount("product", products)}.`;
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
      value.appliesTo === "ITEMS" ? of("BUY") || "no item yet" : "any item";
    return `buying ${bought}, getting ${of("GET") || "no item yet"}`;
  }
  return itemsOnly(value) || value.appliesTo === "ITEMS"
    ? `on ${of("BUY") || "no item yet"}`
    : "on the whole order";
};

const hasOffer = ({ kind, percent, amounts }: Fields) =>
  kind === "FREE_SHIPPING" ||
  (kind === "PERCENT" || kind === "BUY_GET"
    ? percent !== null
    : sentAmounts(kind, amounts).length > 0);

const storesText = (storeIds: string[] | null, stores: Store[]) => {
  if (!storeIds) {
    return stores.length > 1 ? "in every store" : undefined;
  }
  const names = stores
    .filter(({ id }) => storeIds.includes(id))
    .map(({ name }) => name);
  return names.length ? `only in ${formatList(names)}` : "in no store yet";
};

const combinableText = ({ kind, combinable }: Fields) => {
  if (kind === "FREE_SHIPPING") {
    return "adds to the other promotions";
  }
  return combinable ? "combines with other combinable promotions" : undefined;
};

function summaryOf(value: Fields, stores: Store[]) {
  const amount = hasOffer(value) ? valueText(value) : "A discount";
  const minimums = minimumText(value.amounts);
  return [
    `${amount} ${scopeText(value)}`,
    storesText(value.storeIds, stores),
    value.automatic ? "automatic" : "with a code",
    value.kind !== "BUY_GET" &&
    value.kind !== "FIXED_PRICE" &&
    value.minQuantity > 1
      ? `from ${formatCount(value.minQuantity)} eligible items`
      : undefined,
    minimums ? `from ${minimums} of eligible items` : "no minimum",
    combinableText(value),
    value.kind === "BUY_GET" && value.gift ? "added as a gift" : undefined,
    value.oncePerCustomer ? "once per customer" : undefined,
    value.endsAt ? `until ${value.endsAt.replace("T", " ")}` : "no end date",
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
  searching: "Searching…",
  failed: "Search failed. Edit the name to retry.",
  done: "Nothing matches this name.",
};

const codesError = (codes: Codes) => {
  if (
    codes.usageLimit !== undefined &&
    !(Number.isInteger(codes.usageLimit) && codes.usageLimit >= 1)
  ) {
    return "Each code takes at least 1 use, or leave it empty for unlimited";
  }
  if ("code" in codes) {
    return CODE_PATTERN.test(codes.code)
      ? undefined
      : "Use 3 to 32 uppercase letters, digits, - or _";
  }
  if (!(
    Number.isInteger(codes.count) &&
    codes.count >= 1 &&
    codes.count <= 500
  )) {
    return "Generate 1 to 500 codes";
  }
  if (!(
    Number.isInteger(codes.length) &&
    codes.length >= 6 &&
    codes.length <= 16
  )) {
    return "The random part takes 6 to 16 characters";
  }
  return PREFIX_PATTERN.test(codes.prefix)
    ? undefined
    : "The prefix takes up to 16 uppercase letters, digits, - or _";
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
          <span className="text-muted-foreground">Pick a date</span>
        )}
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto flex-row gap-0 p-0">
        <div className="grid min-w-32 content-start gap-0.5 border-e p-2">
          {presets.map(([name, at]) => (
            <Button
              className="justify-start"
              key={name}
              onClick={() => pick(at())}
              size="sm"
              type="button"
              variant="ghost"
            >
              {name}
            </Button>
          ))}
        </div>
        <div className="grid gap-3 p-3">
          <Calendar
            className="p-0 [--cell-size:--spacing(8)]"
            defaultMonth={value ? fromShopInput(value) : undefined}
            mode="single"
            onSelect={(date) =>
              date && onChange(`${toShopInput(date).slice(0, 10)}T${time}`)
            }
            selected={value ? fromShopInput(value) : undefined}
            timeZone={SHOP_TIME_ZONE}
            weekStartsOn={1}
          />
          <InputGroup>
            <InputGroupAddon>
              <InputGroupText>Time</InputGroupText>
            </InputGroupAddon>
            <InputGroupInput
              aria-label="Time"
              className="tabular-nums dark:scheme-dark [&::-webkit-calendar-picker-indicator]:hidden"
              disabled={!day}
              onChange={(e) =>
                e.target.value && onChange(`${day}T${e.target.value}`)
              }
              type="time"
              value={time}
            />
            <InputGroupAddon align="inline-end">
              <InputGroupText>Paris</InputGroupText>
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
              Clear
            </Button>
            <Button onClick={() => setOpen(false)} size="sm" type="button">
              Done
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
        aria-label="Codes"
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
          ["one", "One Code"],
          ["many", "Generate Unique Codes"],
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
              <FieldLabel htmlFor="codes-count">How Many</FieldLabel>
              <NumberInput
                id="codes-count"
                max={500}
                min={1}
                onChange={(count) => onChange({ ...value, count: count ?? 0 })}
                suffix="codes"
                value={value.count}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="codes-prefix">Prefix</FieldLabel>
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
                  placeholder="INFLU-"
                  spellCheck={false}
                  value={value.prefix}
                />
              </InputGroup>
            </Field>
          </div>
          <div className="grid grid-cols-[repeat(auto-fit,minmax(9rem,1fr))] gap-4">
            <Field>
              <FieldLabel htmlFor="codes-length">Random Part</FieldLabel>
              <NumberInput
                id="codes-length"
                max={16}
                min={6}
                onChange={(length) =>
                  onChange({ ...value, length: length ?? 0 })
                }
                suffix="chars"
                value={value.length}
              />
            </Field>
            <UsesField
              onChange={(usageLimit) => onChange({ ...value, usageLimit })}
              value={value.usageLimit}
            />
          </div>
          <FieldDescription>
            Preview:{" "}
            <code className="bg-muted rounded px-1 font-mono">
              {value.prefix}
              {"7Q2K9MXB".padEnd(16, "4").slice(0, value.length || 0)}
            </code>
          </FieldDescription>
        </>
      ) : (
        <div className="grid grid-cols-[repeat(auto-fit,minmax(9rem,1fr))] gap-4">
          <Field>
            <FieldLabel htmlFor="codes-code">Code</FieldLabel>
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
                placeholder="NOEL10"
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
      <FieldLabel htmlFor="codes-uses">Uses per Code</FieldLabel>
      <NumberInput
        id="codes-uses"
        min={1}
        onChange={(uses) => onChange(uses ?? undefined)}
        placeholder="Unlimited"
        suffix="uses"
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
          ? `Code ${codes.code} added.`
          : `${formatCount(codes.count)} codes generated.`,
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
        Add Codes
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Add Codes</DialogTitle>
          <DialogDescription>
            One shared code, or unique random codes for influencers and customer
            service, downloaded as CSV once created.
          </DialogDescription>
        </DialogHeader>
        <CodesFields onChange={setCodes} value={codes} />
        <DialogFooter>
          <DialogClose render={<Button type="button" variant="outline" />}>
            Cancel
          </DialogClose>
          <Button disabled={pending} onClick={submit} type="button">
            {"code" in codes
              ? "Add Code"
              : `Generate ${formatCount(codes.count || 0)}`}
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
      toast.success(`Code ${code} deleted.`);
    } finally {
      setDeleting(false);
    }
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle>Codes</CardTitle>
        <CardDescription>
          Each code has its own usage limit. A code an order used cannot be
          deleted.
        </CardDescription>
        <CardAction className="flex gap-1">
          {discount.codeCount > 1 ? (
            <Button
              onClick={exportCodes}
              size="sm"
              type="button"
              variant="ghost"
            >
              <DownloadIcon data-icon="inline-start" />
              CSV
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
                  <TableHead className="pl-3">Code</TableHead>
                  <TableHead>Usage</TableHead>
                  <TableHead className="pr-3 text-right">
                    <span className="sr-only">Actions</span>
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
                        label={`${code} usage`}
                        limit={usageLimit}
                        used={used}
                      />
                    </TableCell>
                    <TableCell className="pr-3">
                      <div className="flex justify-end gap-1">
                        <Button
                          aria-label={`Copy ${code}`}
                          onClick={async () => {
                            await navigator.clipboard.writeText(code);
                            toast.success(`${code} copied.`);
                          }}
                          size="icon-sm"
                          title="Copy"
                          type="button"
                          variant="ghost"
                        >
                          <CopyIcon />
                        </Button>
                        <Button
                          aria-label={`Delete ${code}`}
                          className="text-muted-foreground hover:text-destructive"
                          disabled={used > 0 || deleting}
                          onClick={() => remove(id, code)}
                          size="icon-sm"
                          title={used ? "Used by orders" : "Delete"}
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
                Newest {formatCount(discount.codes.length)} of{" "}
                {formatCount(discount.codeCount)} codes shown. The CSV has them
                all.
              </p>
            ) : null}
          </div>
        ) : (
          <p className="text-muted-foreground text-sm">
            No code: customers cannot use this discount until you add one.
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
        <CardTitle>Automatic</CardTitle>
        <CardDescription>
          Applies by itself to every cart that meets its rule, without a code.
          Combinable promotions stack; otherwise the cart keeps the one that
          takes the most off.
        </CardDescription>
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
    ? SEARCH_EMPTY[found.status]
    : "Type a name to search.";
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
        placeholder="Search products, variants, categories, collections, stocks…"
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
                  {TARGET_TYPES.find(([type]) => type === target.type)?.[1]}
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
      {TARGET_TYPES.map(([type, title]) => {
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
                    aria-label={`Remove ${target.name}`}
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
  options: readonly (readonly [Key, string, string?])[];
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
          <span className="font-medium">{text}</span>
          {hint ? (
            <span className="text-muted-foreground text-xs font-normal">
              {hint}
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
        <CardTitle>Performance</CardTitle>
      </CardHeader>
      <CardContent className="grid gap-3">
        <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1.5 text-sm tabular-nums">
          <dt className="text-muted-foreground">Orders</dt>
          <dd className="text-right">{formatCount(stats.orders)}</dd>
          <dt className="text-muted-foreground">Pending checkouts</dt>
          <dd className="text-right">{formatCount(stats.pending)}</dd>
          <dt className="text-muted-foreground">Discount given</dt>
          <dd className="text-right">{formatAmounts(stats.discountGiven)}</dd>
          <dt className="text-muted-foreground">Revenue</dt>
          <dd className="text-right">{formatAmounts(stats.revenue)}</dd>
        </dl>
        <Link
          className="text-sm font-medium underline-offset-2 hover:underline"
          search={{ discountId: discount.id }}
          to="/orders"
        >
          View orders →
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
        <CardTitle>Delete Discount</CardTitle>
        <CardDescription>
          Possible until an order uses it. Deactivate it afterwards.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <ConfirmDelete
          action="Delete Discount"
          description="Its codes go with it. Refused once an order used it. This cannot be undone."
          name={inDefault(discount.name)}
          onConfirm={async () => {
            const { error } = await api.discounts({ id: discount.id }).delete();
            if (error) {
              toastProblem(error.value);
              return;
            }
            toast.success("Discount deleted.");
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
    return (index === 0 && VALUE_PLACEHOLDERS[kind]) || "Not offered";
  }
  return !DiscountModel.hasValue(kind) && limitsCurrencies(amounts)
    ? "Not offered"
    : "0.00";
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
            aria-label={shown.length > 1 ? `${title} in ${code}` : undefined}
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
                <FieldLabel htmlFor="value">
                  {label(
                    kind === "FIXED_PRICE" ? "Price per Group" : "Value",
                    "amounts",
                  )}
                </FieldLabel>
                <MoneyInputs {...money} field="value" title="Value" />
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
                      : "From 1 to 100 %",
                }}
              >
                {(field) => (
                  <Field data-invalid={!field.state.meta.isValid}>
                    <FieldLabel htmlFor="percent">
                      {label(
                        kind === "BUY_GET" ? "Off the Offered Items" : "Value",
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
                  <FieldLabel htmlFor="minQuantity">
                    {label(QUANTITY_LABELS[kind], "minQuantity")}
                  </FieldLabel>
                  <NumberInput
                    id="minQuantity"
                    invalid={!field.state.meta.isValid}
                    max={100}
                    min={kind === "FIXED_PRICE" ? 2 : 1}
                    onChange={(next) => field.handleChange(next ?? 0)}
                    suffix="items"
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
                    <FieldLabel htmlFor="getQuantity">
                      {label("Items Offered", "getQuantity")}
                    </FieldLabel>
                    <NumberInput
                      id="getQuantity"
                      invalid={!field.state.meta.isValid}
                      max={100}
                      min={1}
                      onChange={field.handleChange}
                      suffix="items"
                      value={field.state.value}
                    />
                    <FieldErrors errors={field.state.meta.errors} />
                  </Field>
                )}
              </form.Field>
            ) : null}
            <Field>
              <FieldLabel htmlFor="minSubtotal">
                {label("Minimum Eligible Subtotal", "amounts")}
              </FieldLabel>
              <MoneyInputs
                {...money}
                field="minSubtotal"
                title="Minimum eligible subtotal"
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
          value?.length === 0 ? "Pick at least one store" : undefined,
      }}
    >
      {({ state, handleChange }) =>
        stores.length > 1 || state.value ? (
          <Field data-invalid={!state.meta.isValid}>
            <FieldLabel>{label("Applies In", "storeIds")}</FieldLabel>
            <ChoiceGroup
              label="Applies in"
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
  toast.success("Discount created.");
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
        toast.success("Discount saved.");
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
          {saved ? inDefault(saved.name) : "New Discount"}
        </h1>
        {saved ? <StateBadge state={saved.state} /> : null}
      </div>

      <div className="grid gap-6">
        <Card>
          <CardHeader>
            <CardTitle>Details</CardTitle>
            <CardDescription>
              Customers see the name of an automatic promotion in their cart,
              and the code of the others.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <FieldGroup>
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
                        : "Name the discount",
                  }}
                >
                  {(field) => (
                    <div hidden={language.code !== shown} lang={language.code}>
                      <field.TextField
                        autoComplete="off"
                        label={label("Name", "name")}
                        maxLength={100}
                        onChange={(e) =>
                          form.setFieldValue("name", (texts) =>
                            withText(texts, language.code, e.target.value),
                          )
                        }
                        placeholder={
                          language.code === locale
                            ? "Christmas 2026…"
                            : form.getFieldValue("name")[locale]
                        }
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
                      <FieldLabel>{label("Applies", "automatic")}</FieldLabel>
                      <ChoiceGroup
                        label="Applies"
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
                    <FieldLabel>{label("Type", "kind")}</FieldLabel>
                    <ChoiceGroup
                      label="Type"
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
                          label={label(
                            "Add the offered variant to the cart as a gift (a single variant, 100 % off)",
                            "gift",
                          )}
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
                      Free shipping always adds to the other promotions.
                    </p>
                  ) : (
                    <form.AppField name="combinable">
                      {(field) => (
                        <field.CheckboxField
                          label={label(
                            "Combines with other combinable promotions",
                            "combinable",
                          )}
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
                            ? "Once per customer, only for customers signed in to an account"
                            : "Once per customer, across every code of this discount",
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
              {label("Applies To", "appliesTo", "targets")}
            </CardTitle>
            <CardDescription>
              An item is eligible when it matches any target. A stock reaches
              every variant that draws from it.
            </CardDescription>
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
                            kind === "BUY_GET" ? "Customer buys" : "Applies to"
                          }
                          onChange={field.handleChange}
                          options={[
                            [
                              "ORDER",
                              kind === "BUY_GET"
                                ? "Buys any item"
                                : "Whole order",
                            ],
                            [
                              "ITEMS",
                              kind === "BUY_GET"
                                ? "Buys specific items"
                                : "Specific items",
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
                            return "Add at least one offered item";
                          }
                          if (scope !== "GET_ONLY" && !has("BUY")) {
                            return scope === "BUY_GET"
                              ? "Add at least one bought item"
                              : "Add at least one target";
                          }
                        },
                      }}
                    >
                      {(field) => (
                        <Field data-invalid={!field.state.meta.isValid}>
                          {rolesOf(scope).map(([role, title, hint]) => {
                            const own = field.state.value.filter(
                              (target) => target.role === role,
                            );
                            const others = field.state.value.filter(
                              (target) => target.role !== role,
                            );
                            return (
                              <div className="grid gap-3" key={role}>
                                {scope === "ITEMS" ? null : (
                                  <FieldLabel>{title}</FieldLabel>
                                )}
                                <TargetPicker
                                  label={`Add a target to ${title.toLowerCase()}`}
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
                                  <FieldDescription>{hint}</FieldDescription>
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
                      {label("Codes", "codes")}
                    </CardTitle>
                    <CardDescription>
                      What customers type at checkout. Add more codes once the
                      discount exists.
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
            <CardTitle>Status</CardTitle>
            <CardDescription>Dates are in Paris time.</CardDescription>
          </CardHeader>
          <CardContent>
            <FieldGroup>
              <form.AppField name="active">
                {(field) => (
                  <field.CheckboxField label={label("Active", "active")} />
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
                        return "Enter a valid date and time";
                      }
                      return toShopInput(fromShopInput(value)) === value
                        ? undefined
                        : "This time does not exist in Paris (clocks go forward)";
                    },
                  }}
                >
                  {(field) => (
                    <Field data-invalid={!field.state.meta.isValid}>
                      <FieldLabel htmlFor={key}>{label(title, key)}</FieldLabel>
                      <ShopDateTime
                        defaultTime={defaultTime}
                        id={key}
                        invalid={!field.state.meta.isValid}
                        onChange={field.handleChange}
                        presets={presets}
                        value={field.state.value}
                      />
                      {field.state.value ? null : (
                        <FieldDescription>{empty}</FieldDescription>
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
            <CardTitle>Summary</CardTitle>
          </CardHeader>
          <CardContent>
            <form.Subscribe selector={(state) => state.values}>
              {(values) => (
                <div className="grid gap-2">
                  <p className="text-sm leading-relaxed first-letter:uppercase">
                    {summaryOf(values, stores)}.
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
                  : { action: "Create Discount", title: "New discount" }
              }
              onDiscard={isDefault ? undefined : () => form.reset()}
            />
          )
        }
      </form.Subscribe>
    </form>
  );
}
