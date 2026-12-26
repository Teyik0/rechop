import { STOCK_UNITS } from "@rechop/server/modules/inventories/model";
import { parsedAsFormField } from "@rechop/server/modules/mcp/approvals";
import { PHOTO_REF } from "@rechop/server/modules/mcp/constants";
import { CURRENCIES } from "@rechop/server/modules/price-lists/constants";

import {
  countryName,
  formatCount,
  formatDate,
  formatDateTime,
  formatPrice,
  formatRate,
  formatStock,
} from "./format";
import { languageName } from "./locales";

export type Fields = Record<string, unknown>;
type Currency = (typeof CURRENCIES)[number];
type Dimension = keyof typeof STOCK_UNITS;

export interface Shown {
  photo?: string;
  text?: string;
}

export interface Change {
  after?: Shown;
  before?: Shown;
  cleared?: true;
  path: string[];
  removed?: true;
}

type InDefault = (texts: Fields) => string;

export interface Known {
  currencyOf: (storeId: string) => Currency | undefined;
  dimensionOf: (stockId: string) => Dimension | undefined;
  inDefault: InDefault;
  nameOf: (kind: string, id: string) => string | undefined;
  photo: (ref: string) => string | undefined;
}

interface Scope {
  currency?: Currency;
  currencyNow?: Currency;
  dimension?: Dimension;
  known: Known;
  now?: Fields;
  path: string[];
}

const UUID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/u;
const MOMENT = /^\d{4}-\d{2}-\d{2}T/u;
const DAY = /^\d{4}-\d{2}-\d{2}$/u;
const CAPITAL = /(?=[A-Z])/u;

const VERSIONS = new Set(["x_version", "version"]);
const OPERATIONS = ["create", "update", "delete", "add", "remove", "release"];
const LANGUAGES = new Set(["code", "defaultLocale", "locale", "locales"]);
const CHOICES = new Set([
  "appliesTo",
  "assortment",
  "dimension",
  "kind",
  "status",
]);
const MONEY = new Set(["amount", "minSubtotal", "value"]);
const RATES = new Set(["defaultTaxRate", "taxRate"]);
const STOCK_AMOUNTS = new Set([
  "adjust",
  "count",
  "lowStockAt",
  "onHand",
  "quantity",
  "quantityPerUnit",
]);
const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
const HOURS = new Set([...DAYS, "ranges"]);
const DESCRIBED_WHOLE = new Set([
  ...HOURS,
  "amounts",
  "slots",
  "stock",
  "targets",
]);

const KINDS: Record<string, string> = {
  attributeId: "attribute",
  attributeValueIds: "value",
  categoryId: "category",
  collectionId: "collection",
  collectionIds: "collection",
  collections: "collection",
  copyFrom: "store",
  from: "location",
  imageId: "photo",
  inventoryId: "stock",
  locationId: "location",
  locations: "location",
  productId: "product",
  productIds: "product",
  products: "product",
  shareWith: "store",
  storeId: "store",
  storeIds: "store",
  stores: "store",
  to: "location",
  variantId: "variant",
};

const LABELS: Record<string, string> = {
  adjust: "In stock",
  alertEmail: "Email for new orders",
  amounts: "Amounts",
  appliesTo: "Applies to",
  assortment: "What it sells",
  attributeId: "Attribute",
  attributeValueIds: "Options",
  attributes: "Attribute",
  categoryId: "Category",
  collectionIds: "Collections",
  contactEmail: "Reply email",
  copyFrom: "Prices copied from",
  count: "In stock",
  defaultLocale: "Main language",
  defaultTaxRate: "Default VAT",
  dimension: "Counted in",
  exceptions: "Closure or special hours",
  gallery: "Photo",
  imageId: "Photo",
  images: "Photo",
  inventories: "Stock",
  locales: "Languages",
  locationId: "Location",
  lowStockAt: "Low stock alert",
  maxDays: "Longest delivery",
  minQuantity: "From quantity",
  minSubtotal: "Minimum",
  names: "Name",
  onHand: "In stock",
  productIds: "Products",
  readyMinutes: "Ready in",
  shareWith: "Prices shared with",
  sites: "Websites",
  sku: "SKU",
  slots: "Contents",
  stock: "Takes from stock",
  storeIds: "Stores",
  taxRate: "VAT",
  targets: "On",
  url: "Photo",
  values: "Attribute value",
  variants: "Variant",
};

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export const labelOf = (key: string) =>
  LABELS[key] ?? capital(key.split(CAPITAL).join(" ").toLowerCase());

export const isFields = (value: unknown): value is Fields =>
  typeof value === "object" &&
  value !== null &&
  !(Array.isArray(value) || value instanceof Date);

const listOf = (value: unknown): unknown[] =>
  Array.isArray(value) ? value : [];

const fieldsIn = (value: unknown) => listOf(value).filter(isFields);

const words = (value: unknown) => (typeof value === "string" ? value : "");

export const parsedDeep = (value: unknown): unknown => {
  const parsed = parsedAsFormField(value);
  if (Array.isArray(parsed)) {
    return parsed.map(parsedDeep);
  }
  return isFields(parsed)
    ? Object.fromEntries(
        Object.entries(parsed).map(([key, child]) => [key, parsedDeep(child)]),
      )
    : parsed;
};

export const isCurrency = (value: unknown): value is Currency =>
  CURRENCIES.some((currency) => currency === value);

export const isDimension = (value: unknown): value is Dimension =>
  typeof value === "string" && value in STOCK_UNITS;

const TEXTS = ["name", "names", "value", "caption"];

const givenName = (item: Fields, inDefault: InDefault) => {
  const texts = TEXTS.map((key) => item[key]).find(Boolean);
  if (isFields(texts)) {
    return inDefault(texts);
  }
  return words(texts) || words(item.label) || words(item.code);
};

export const nameOfItem = (item: Fields, inDefault: InDefault): string => {
  const options = fieldsIn(item.attributeValues)
    .map(({ value }) => (isFields(value) ? inDefault(value) : ""))
    .join(" · ");
  const translated = isFields(item.translations)
    ? Object.fromEntries(
        Object.entries(item.translations).flatMap(([locale, texts]) =>
          isFields(texts) ? [[locale, texts.name]] : [],
        ),
      )
    : {};
  return (
    options ||
    givenName(item, inDefault) ||
    inDefault(translated) ||
    (item.startsOn ? formatDate(words(item.startsOn)) : "")
  );
};

const photoIn = (item?: Fields) =>
  words(item?.urlThumb) || words(item?.url) || undefined;

const numberText = (key: string, value: number, scope: Scope) => {
  if (RATES.has(key)) {
    return formatRate(value);
  }
  if (MONEY.has(key) && scope.currency) {
    return formatPrice(value, scope.currency);
  }
  if (STOCK_AMOUNTS.has(key) && scope.dimension) {
    return formatStock(value, scope.dimension);
  }
  const units: Record<string, string> = {
    maxDays: `${value} days`,
    percent: `${value} %`,
    position: `${value + 1}`,
    readyMinutes: `${value} min`,
  };
  return units[key] ?? formatCount(value);
};

const wordsText = (key: string, value: string, { known }: Scope) => {
  if (LANGUAGES.has(key) && value.length === 2) {
    return languageName(value);
  }
  if (key === "country") {
    return countryName(value);
  }
  if (UUID.test(value)) {
    return known.nameOf(KINDS[key] ?? key, value) ?? value;
  }
  if (MOMENT.test(value)) {
    return formatDateTime(value);
  }
  if (DAY.test(value)) {
    return formatDate(value);
  }
  return CHOICES.has(key)
    ? capital(value.replaceAll("_", " ").toLowerCase())
    : value;
};

const targetText = (target: Fields, scope: Scope) => {
  const [key = "", id] =
    Object.entries(target).find(([name]) => name in KINDS) ?? [];
  return textOf(key, id, scope);
};

const surchargesText = (option: Fields, scope: Scope) => {
  const added = isFields(option.surcharges)
    ? Object.entries(option.surcharges)
    : fieldsIn(option.surcharges).map(
        ({ amount, storeId }) => [words(storeId), amount] as const,
      );
  const texts = added.flatMap(([storeId, amount]) =>
    typeof amount === "number" && amount > 0
      ? [
          `+${textOf("amount", amount, { ...scope, currency: scope.known.currencyOf(storeId) })}`,
        ]
      : [],
  );
  return texts.length > 0 ? ` (${texts.join(", ")})` : "";
};

const itemText = (key: string, item: unknown, scope: Scope): string => {
  if (!isFields(item)) {
    return textOf(key, item, scope);
  }
  if (key === "slots") {
    const options = fieldsIn(item.options).map(
      (option) => targetText(option, scope) + surchargesText(option, scope),
    );
    return `${item.quantity} × ${options.join(" or ")}`;
  }
  if (key === "stock") {
    const id = words(item.inventoryId);
    const dimension = scope.known.dimensionOf(id);
    const name = id ? textOf("inventoryId", id, scope) : words(item.ref);
    return `${textOf("quantityPerUnit", item.quantityPerUnit, { ...scope, dimension })} of ${name}`;
  }
  if (key === "targets") {
    const known = [item.name, item.detail].filter(Boolean).join(" · ");
    return `${known || targetText(item, scope)}${item.role === "GET" ? " (given)" : ""}`;
  }
  if ("opens" in item && "closes" in item) {
    return `${item.opens}–${item.closes}`;
  }
  const inside = {
    ...scope,
    currency: isCurrency(item.currency) ? item.currency : scope.currency,
  };
  return Object.entries(item)
    .filter(([name, value]) => name !== "currency" && value !== null)
    .map(([name, value]) => `${labelOf(name)} ${textOf(name, value, inside)}`)
    .join(", ");
};

const EMPTY: Record<string, string> = {
  hours: "Not published",
  storeIds: "Every store",
};

const textOf = (key: string, value: unknown, scope: Scope): string => {
  if (value === null || value === undefined || value === "") {
    return EMPTY[key] ?? "None";
  }
  if (value instanceof Date) {
    return formatDateTime(value);
  }
  if (typeof value === "boolean") {
    return value ? "Yes" : "No";
  }
  if (typeof value === "number") {
    return numberText(key, value, scope);
  }
  if (typeof value === "string") {
    return wordsText(key, value, scope);
  }
  if (Array.isArray(value) && value.length > 0) {
    return value.map((item) => itemText(key, item, scope)).join(", ");
  }
  if (Array.isArray(value)) {
    return HOURS.has(key) ? "Closed" : "None";
  }
  return itemText(key, value, scope);
};

const shownAs = (
  key: string,
  value: unknown,
  scope: Scope,
  online = false,
): Shown => {
  const text = words(value);
  if (PHOTO_REF.test(text)) {
    return { photo: scope.known.photo(text), text: text.replace(":", " ") };
  }
  if (key === "url" && text && online) {
    return { photo: text, text: "" };
  }
  if (key === "imageId" && text) {
    return { photo: scope.known.nameOf("photo", text), text: "" };
  }
  return { text: textOf(key, value, scope) };
};

const NOW: Record<string, (now: Fields) => unknown> = {
  attributeValueIds: (now) => fieldsIn(now.attributeValues).map(({ id }) => id),
  collectionIds: (now) => now.collectionIds,
  defaultLocale: (now) =>
    fieldsIn(now.locales).find(({ isDefault }) => isDefault)?.code,
  url: (now) => photoIn(isFields(now.image) ? now.image : now),
  values: (now) =>
    fieldsIn(now.attributes).flatMap(({ values }) => listOf(values)),
};

const nowOf = (key: string, now?: Fields) =>
  now && (NOW[key]?.(now) ?? now[key]);

const same = (a?: Shown, b?: Shown) =>
  a !== undefined && a.text === b?.text && a.photo === b?.photo;

const leaf = (key: string, value: unknown, scope: Scope): Change[] => {
  const before = scope.now
    ? shownAs(
        key,
        nowOf(key, scope.now),
        { ...scope, currency: scope.currencyNow ?? scope.currency },
        true,
      )
    : undefined;
  const after = shownAs(key, value, scope);
  return same(before, after)
    ? []
    : [
        {
          after,
          before,
          cleared: before && value === null ? true : undefined,
          path: [...scope.path, labelOf(key)],
        },
      ];
};

const textNow = (locale: string, field: string, now?: Fields) => {
  if (!now) {
    return;
  }
  const translations = isFields(now.translations) ? now.translations : {};
  const texts = translations[locale];
  const byField = now[field] ?? (field === "name" ? now.names : undefined);
  return (
    (isFields(texts) ? texts[field] : undefined) ??
    (isFields(byField) ? byField[locale] : undefined) ??
    (field === "name" && isFields(now.value) ? now.value[locale] : undefined)
  );
};

const written = (entry: Fields, scope: Scope, isNew: boolean): Change[] => {
  const { locale, ...texts } = entry;
  const language = words(locale);
  return Object.entries(texts).flatMap(([field, text]) => {
    const before = isNew ? undefined : textNow(language, field, scope.now);
    return before === text
      ? []
      : [
          {
            after: { text: words(text) },
            before: before === undefined ? undefined : { text: words(before) },
            path: [...scope.path, labelOf(field), languageName(language)],
          },
        ];
  });
};

const textsOf = (value: unknown, scope: Scope): Change[] => {
  if (!isFields(value)) {
    return fieldsIn(value).flatMap((entry) => written(entry, scope, true));
  }
  return [
    ...fieldsIn(value.create).flatMap((entry) => written(entry, scope, true)),
    ...fieldsIn(value.update).flatMap((entry) => written(entry, scope, false)),
    ...listOf(value.delete).map((locale) => ({
      before: {
        text: words(
          textNow(words(locale), "name", scope.now) ??
            textNow(words(locale), "caption", scope.now),
        ),
      },
      path: [...scope.path, "Texts", languageName(words(locale))],
      removed: true as const,
    })),
  ];
};

const pricesOf = (value: unknown, scope: Scope): Change[] => {
  if (isFields(value) && ("shareWith" in value || "copyFrom" in value)) {
    return fieldsChanges(value, scope);
  }
  const { known, now } = scope;
  const prices = isFields(now?.prices) ? now.prices : undefined;
  const shown = (storeId: unknown, amount: unknown) => ({
    text: textOf("amount", amount, {
      ...scope,
      currency: known.currencyOf(words(storeId)),
    }),
  });
  const pathOf = (storeId: unknown) => [
    ...scope.path,
    "Price",
    known.nameOf("prices", words(storeId)) ??
      known.nameOf("store", words(storeId)) ??
      words(storeId),
  ];
  const edits = isFields(value) ? value : { create: value };
  const set = [...fieldsIn(edits.create), ...fieldsIn(edits.update)].flatMap(
    ({ amount, storeId }) => {
      const before = prices?.[words(storeId)];
      return before === amount
        ? []
        : [
            {
              after: shown(storeId, amount),
              before: before === undefined ? undefined : shown(storeId, before),
              path: pathOf(storeId),
            },
          ];
    },
  );
  const removed = listOf(edits.delete).map((storeId) => ({
    before: prices && shown(storeId, prices[words(storeId)]),
    path: pathOf(storeId),
    removed: true as const,
  }));
  if (isFields(value) || set.length > 0) {
    return [...set, ...removed];
  }
  return [{ after: { text: "No price" }, path: [...scope.path, "Price"] }];
};

const IDS = ["id", "imageId", "country", "storeId", "host"];

const itemIn = (key: string, id: unknown, now?: Fields) =>
  fieldsIn(nowOf(key, now)).find((item) =>
    IDS.some((name) => name in item && item[name] === id),
  );

const scopeOf = (item: Fields, scope: Scope, name: string): Scope => ({
  ...scope,
  dimension: isDimension(item.dimension) ? item.dimension : scope.dimension,
  path: name ? [...scope.path, name] : scope.path,
});

const itemPath = (key: string, item: Fields, scope: Scope) =>
  item.country
    ? countryName(words(item.country))
    : nameOfItem(item, scope.known.inDefault) ||
      (key === "variants" ? "" : labelOf(key));

const createdIn = (key: string, value: unknown, scope: Scope): Change[] =>
  fieldsIn(value).flatMap((item, index, { length }) => {
    const { country, id: _, ref: __, ...fields } = item;
    const name = country
      ? countryName(words(country))
      : `New ${labelOf(key).toLowerCase()}${length > 1 ? ` ${index + 1}` : ""}`;
    return fieldsChanges(fields, {
      ...scopeOf(item, scope, name),
      now: undefined,
    });
  });

const updatedIn = (key: string, value: unknown, scope: Scope): Change[] =>
  fieldsIn(value).flatMap((item) => {
    const { country, id, imageId, ...fields } = item;
    const now = itemIn(key, id ?? imageId ?? country, scope.now);
    return fieldsChanges(fields, {
      ...scopeOf(now ?? item, scope, itemPath(key, now ?? item, scope)),
      now,
    });
  });

const REFERRED = new Set(["add", "remove", "release"]);

const namedIn = (key: string, value: unknown, scope: Scope): Shown[] =>
  listOf(value).map((id) => {
    const item = itemIn(key, id, scope.now);
    const photo =
      photoIn(item) ??
      (key === "images" ? scope.known.nameOf("photo", words(id)) : undefined);
    const text = (item && itemPath(key, item, scope)) || textOf(key, id, scope);
    return photo
      ? { photo, text: nameOfItem(item ?? {}, scope.known.inDefault) }
      : { text };
  });

const editsOf = (key: string, edits: Fields, scope: Scope): Change[] => {
  const path = [...scope.path, labelOf(key)];
  return [
    ...createdIn(key, edits.create, scope),
    ...updatedIn(key, edits.update, scope),
    ...namedIn(key, edits.add, scope).map((after) => ({ after, path })),
    ...[
      ...namedIn(key, edits.delete, scope),
      ...namedIn(key, edits.remove, scope),
    ].map((before) => ({ before, path, removed: true as const })),
    ...namedIn(key, edits.release, scope).map((after) => ({
      after,
      path: [...path, "Kept as a shared stock"],
    })),
  ];
};

const isEdits = (value: Fields) => {
  const keys = Object.keys(value);
  return keys.every((key) => OPERATIONS.includes(key) || REFERRED.has(key));
};

const adjusted = (adjust: number, scope: Scope): Change[] => {
  const onHand = scope.now?.onHand ?? scope.now?.quantity;
  const after = typeof onHand === "number" ? onHand + adjust : undefined;
  return [
    {
      after: {
        text:
          after === undefined
            ? `${adjust > 0 ? "+" : ""}${adjust}`
            : textOf("onHand", after, scope),
      },
      before:
        after === undefined
          ? undefined
          : { text: textOf("onHand", onHand, scope) },
      path: [...scope.path, labelOf("adjust")],
    },
  ];
};

const fieldChanges = (key: string, value: unknown, scope: Scope): Change[] => {
  if (key === "translations" || key === "names") {
    return textsOf(value, scope);
  }
  if (key === "prices") {
    return pricesOf(value, scope);
  }
  if (key === "adjust" && typeof value === "number") {
    return adjusted(value, scope);
  }
  if (key === "locationId") {
    return [
      {
        after: { text: textOf(key, value, scope) },
        path: [...scope.path, labelOf(key)],
      },
    ];
  }
  if (DESCRIBED_WHOLE.has(key)) {
    return leaf(key, value, scope);
  }
  if (isFields(value) && isEdits(value)) {
    return editsOf(key, value, scope);
  }
  if (isFields(value)) {
    const now = nowOf(key, scope.now);
    return fieldsChanges(value, {
      ...scope,
      now: scope.now && (isFields(now) ? now : {}),
      path: key === "week" ? scope.path : [...scope.path, labelOf(key)],
    });
  }
  return fieldsIn(value).length > 0
    ? createdIn(key, value, scope)
    : leaf(key, value, scope);
};

export const fieldsChanges = (fields: Fields, scope: Scope): Change[] =>
  Object.entries(fields)
    .toSorted(([a], [b]) => DAYS.indexOf(a) - DAYS.indexOf(b))
    .flatMap(([key, value]) =>
      VERSIONS.has(key) || value === undefined
        ? []
        : fieldChanges(key, value, scope),
    );

export const idsIn = (value: unknown, kind?: string): [string, string][] => {
  if (Array.isArray(value)) {
    return value.flatMap((item) => idsIn(item, kind));
  }
  if (isFields(value)) {
    return Object.entries(value).flatMap(([key, child]) =>
      idsIn(child, KINDS[key] ?? (OPERATIONS.includes(key) ? kind : undefined)),
    );
  }
  return kind && typeof value === "string" && UUID.test(value)
    ? [[kind, value]]
    : [];
};
