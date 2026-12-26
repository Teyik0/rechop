import { omittedRule } from "@rechop/server/modules/discounts/model";
import { withIsoDays } from "@rechop/server/modules/locations/opening-hours";
import { PHOTO_REF } from "@rechop/server/modules/mcp/constants";

import { api } from "./api";
import type { Change, Fields } from "./chat-changes";
import {
  fieldsChanges,
  idsIn,
  isCurrency,
  isDimension,
  isFields,
  labelOf,
  nameOfItem,
  parsedDeep,
} from "./chat-changes";
import { formatCount, formatDate, formatStock } from "./format";
import type { useLocales } from "./locales";
import { languageName } from "./locales";
import type { PriceList } from "./prices";
import type { Store } from "./stores";

const COMPONENTS_AT_ONCE = 10;
const PRODUCTS_AT_ONCE = 100;

export interface Shop {
  locale: ReturnType<typeof useLocales>["locale"];
  photos: string[];
  priceLists: PriceList[];
  stores: Store[];
}

export interface Section {
  changes: Change[];
  photo?: string;
  title: string;
}

interface Subject {
  args: Fields;
  changes?: Change[];
  now?: Fields;
  photo?: string;
  title?: string;
}

const words = (value: unknown) => (typeof value === "string" ? value : "");

const texts = (value: unknown) => (isFields(value) ? value : {});

const photoAt = (photos: string[], url: string) =>
  PHOTO_REF.test(url)
    ? photos[Number(url.slice("photo:".length)) - 1]
    : undefined;

const inLocale = (locale: string) => (value: unknown) => {
  const given = texts(value);
  return words(given[locale]) || words(Object.values(given).find(Boolean));
};

const without = (args: Fields, ...keys: string[]) =>
  Object.fromEntries(
    Object.entries(args).filter(([key]) => !keys.includes(key)),
  );

const stockMoved = (
  place: string,
  before: number,
  moved: number,
  dimension: Parameters<typeof formatStock>[1],
): Change => ({
  after: { text: formatStock(before + moved, dimension) },
  before: { text: formatStock(before, dimension) },
  path: ["In stock", place],
});

type Named = [string, string][];

const namesHere = (item: Fields, inDefault: (value: unknown) => string) => {
  const id = words(item.id);
  const name = words(item.name) || inDefault(item.name);
  const named: Named = [];
  if (item.variantId && item.productName) {
    const full = [item.productName, item.label].map(inDefault);
    named.push([`variant:${item.variantId}`, full.filter(Boolean).join(" · ")]);
  }
  if (item.collectionId && name) {
    named.push([`collection:${item.collectionId}`, name]);
  }
  if (item.inventoryId && name) {
    named.push([`stock:${item.inventoryId}`, name]);
  }
  if (item.dimension) {
    named.push(
      [`stock:${id}`, name],
      [`dimension:${id}`, words(item.dimension)],
    );
  }
  if (item.attributes) {
    named.push([`category:${id}`, name]);
  }
  if (item.values) {
    named.push([`attribute:${id}`, name]);
  }
  if (item.value) {
    named.push([`value:${id}`, inDefault(item.value)]);
  }
  if (item.url || item.urlThumb) {
    named.push([`photo:${id}`, words(item.urlThumb) || words(item.url)]);
  }
  return named;
};

const namesIn = (
  value: unknown,
  inDefault: (value: unknown) => string,
): Named => {
  if (Array.isArray(value)) {
    return value.flatMap((item) => namesIn(item, inDefault));
  }
  return isFields(value)
    ? [
        ...namesHere(value, inDefault),
        ...Object.values(value).flatMap((item) => namesIn(item, inDefault)),
      ]
    : [];
};

const product = async (args: Fields, { locale }: Shop): Promise<Subject> => {
  const { data } = await api
    .products({ id: words(args.id) })
    .get({ query: { locale } });
  return {
    args: without(args, "id"),
    now: data ? { ...data } : undefined,
    photo: data?.images[0]?.urlThumb,
    title: data ? nameOfItem({ ...data }, inLocale(locale)) : undefined,
  };
};

const category = async (args: Fields, { locale }: Shop): Promise<Subject> => {
  const [{ data }, listed] = await Promise.all([
    api.categories({ id: words(args.id) }).get(),
    "position" in args
      ? api.categories.get({ query: { locale, take: 100 } })
      : undefined,
  ]);
  const place = listed?.data?.findIndex(({ id }) => id === args.id) ?? -1;
  return {
    args: without(args, "id"),
    now: data ? { ...data, ...(place >= 0 && { position: place }) } : undefined,
    photo: data?.image?.urlThumb,
    title: inLocale(locale)(data?.name),
  };
};

const collection = async (args: Fields, { locale }: Shop): Promise<Subject> => {
  const { data } = await api.collections({ id: words(args.id) }).get();
  return {
    args: without(args, "id"),
    now: data ? { ...data } : undefined,
    title: inLocale(locale)(data?.name),
  };
};

const inventory = async (args: Fields): Promise<Subject> => {
  const id = words(args.id);
  const [{ data: stock }, { data: levels }] = await Promise.all([
    api.inventories({ id }).get(),
    api.inventories({ id }).levels.get(),
  ]);
  const level = args.locationId
    ? levels?.find(({ locationId }) => locationId === args.locationId)
    : levels?.[0];
  return {
    args: without(args, "id"),
    now: stock
      ? { ...stock, count: level?.onHand ?? 0, onHand: level?.onHand ?? 0 }
      : undefined,
    photo: stock?.productImg ?? undefined,
    title: stock?.name,
  };
};

const transfer = async (args: Fields): Promise<Subject> => {
  const id = words(args.id);
  const { quantity } = args;
  const [{ data: stock }, { data: levels }] = await Promise.all([
    api.inventories({ id }).get(),
    api.inventories({ id }).levels.get(),
  ]);
  const read =
    stock && typeof quantity === "number"
      ? { moved: quantity, dimension: stock.dimension }
      : undefined;
  const at = (place: unknown, sign: 1 | -1) => {
    const level = levels?.find(({ locationId }) => locationId === place);
    return read && level
      ? [
          stockMoved(
            level.locationName,
            level.onHand,
            sign * read.moved,
            read.dimension,
          ),
        ]
      : [];
  };
  const changes = [...at(args.from, -1), ...at(args.to, 1)];
  return {
    args: changes.length === 2 ? {} : without(args, "id"),
    changes,
    photo: stock?.productImg ?? undefined,
    title: stock?.name,
  };
};

const assembly = async (args: Fields, { locale }: Shop): Promise<Subject> => {
  const variantId = words(args.variantId);
  const { data: recipe } = await api.inventories.assembly({ variantId }).get({
    query: args.locationId ? { locationId: words(args.locationId) } : {},
  });
  const { data: pack } = recipe
    ? await api.products({ id: recipe.productId }).get({ query: { locale } })
    : { data: null };
  const variant = pack?.variants.find(({ id }) => id === variantId);
  const known = inLocale(locale);
  const { quantity } = args;
  const ready = recipe?.ready ?? 0;
  return {
    args: without(args, "variantId", ...(recipe ? ["quantity"] : [])),
    changes:
      recipe && typeof quantity === "number"
        ? [
            {
              after: { text: formatCount(ready + quantity) },
              before: { text: formatCount(ready) },
              path: ["Ready-made packs"],
            },
          ]
        : [],
    photo: pack?.images[0]?.urlThumb,
    title: [
      pack && nameOfItem({ ...pack }, known),
      variant && nameOfItem({ ...variant }, known),
    ]
      .filter(Boolean)
      .join(" · "),
  };
};

const discount = async (args: Fields, { locale }: Shop): Promise<Subject> => {
  const { data } = await api.discounts({ id: words(args.id) }).get();
  const code = data?.codes.find(({ id }) => id === args.codeId)?.code;
  return {
    args: without(args, "id", ...(code ? ["codeId"] : [])),
    now: data ? { ...data } : undefined,
    title: [code, inLocale(locale)(data?.name)].filter(Boolean).join(" · "),
  };
};

const discountRule = async (args: Fields, shop: Shop): Promise<Subject> => ({
  ...(await discount(args, shop)),
  args: {
    percent: null,
    targets: [],
    ...omittedRule,
    ...without(args, "id"),
  },
});

const addedCodes = async (args: Fields, shop: Shop): Promise<Subject> => ({
  ...(await discount(args, shop)),
  now: undefined,
});

const store = async (args: Fields): Promise<Subject> => {
  const { data } = await api.stores({ storeId: words(args.storeId) }).get();
  return {
    args: without(args, "storeId"),
    changes:
      isFields(args.prices) && Object.keys(args.prices).length === 0
        ? [
            {
              after: {
                text: "Its own, all empty: it sells nothing until its products are priced",
              },
              cleared: true,
              path: ["Prices"],
            },
          ]
        : [],
    now: data ? { ...data } : undefined,
    title: data?.name,
  };
};

const location = async (args: Fields): Promise<Subject> => {
  const { data } = await api
    .locations({ locationId: words(args.locationId) })
    .get();
  const now = data ? withIsoDays({ ...data }) : undefined;
  return {
    args: without(args, "locationId"),
    changes:
      args.hours === null
        ? (now?.exceptions ?? []).map(({ label, startsOn }) => ({
            before: { text: label || formatDate(startsOn) },
            path: [labelOf("exceptions")],
            removed: true as const,
          }))
        : [],
    now,
    title: data?.name,
  };
};

const language = (args: Fields): Promise<Subject> =>
  Promise.resolve({
    args: without(args, "code"),
    title: languageName(words(args.code)),
  });

const position = (image: Fields) => Number(image.position ?? 0);

const byLocale = (translations: unknown) =>
  Object.fromEntries(
    (Array.isArray(translations) ? translations : [])
      .filter(isFields)
      .map(({ locale, ...text }) => [words(locale), text]),
  );

const created = (args: Fields, { locale, photos }: Shop): Promise<Subject> => {
  const images = Array.isArray(args.images) ? args.images.filter(isFields) : [];
  const [cover = args] = images.toSorted((a, b) => position(a) - position(b));
  return Promise.resolve({
    args,
    photo: photoAt(photos, words(cover.url)),
    title: nameOfItem(
      { ...args, translations: byLocale(args.translations) },
      inLocale(locale),
    ),
  });
};

const READERS: Record<string, (args: Fields, shop: Shop) => Promise<Subject>> =
  {
    add_discount_codes: addedCodes,
    add_language: language,
    assemble_packs: assembly,
    delete_category: category,
    delete_collection: collection,
    delete_discount: discount,
    delete_discount_code: discount,
    delete_inventory: inventory,
    delete_location: location,
    delete_product: product,
    remove_language: language,
    transfer_stock: transfer,
    update_category: category,
    update_collection: collection,
    update_discount: discountRule,
    update_inventory: inventory,
    update_language: language,
    update_location: location,
    update_product: product,
    update_store: store,
    verify_store_site: store,
  };

const chunks = (ids: string[], size: number) =>
  Array.from({ length: Math.ceil(ids.length / size) }, (_, index) =>
    ids.slice(index * size, (index + 1) * size),
  );

const LOOKUPS: Record<string, (ids: string[], shop: Shop) => Promise<Named>> = {
  category: async (ids, { locale }) => {
    const found = await Promise.all(
      ids.map(async (id) => await api.categories({ id }).get()),
    );
    return found.flatMap(({ data }) =>
      data ? namesIn({ ...data }, inLocale(locale)) : [],
    );
  },
  collection: async (_, { locale }) => {
    const { data } = await api.collections.get();
    return (data ?? []).map(({ id, name }) => [
      `collection:${id}`,
      inLocale(locale)(name),
    ]);
  },
  location: async () => {
    const { data } = await api.locations.get();
    return (data ?? []).map(({ id, name }) => [`location:${id}`, name]);
  },
  product: async (ids, { locale }) => {
    const found = await Promise.all(
      chunks(ids, PRODUCTS_AT_ONCE).map(
        async (some) =>
          await api.products.get({
            query: { ids: some, locale, take: PRODUCTS_AT_ONCE },
          }),
      ),
    );
    return found.flatMap(({ data }) =>
      (data ?? []).map(({ id, name }): [string, string] => [
        `product:${id}`,
        name,
      ]),
    );
  },
  stock: async (ids) => {
    const found = await Promise.all(
      ids.map(async (id) => await api.inventories({ id }).get()),
    );
    return found.flatMap(({ data }) =>
      data ? namesIn({ ...data }, words) : [],
    );
  },
  variant: async (ids, { locale }) => {
    const found = await Promise.all(
      chunks(ids, COMPONENTS_AT_ONCE).map(
        async (some) =>
          await api.products.components.get({ query: { ids: some } }),
      ),
    );
    return found.flatMap(({ data }) =>
      (data?.variants ?? []).map(
        ({ label, productName, variantId }): [string, string] => [
          `variant:${variantId}`,
          [productName, label]
            .map(inLocale(locale))
            .filter(Boolean)
            .join(" · "),
        ],
      ),
    );
  },
};

const shownFor = async (
  { args, changes = [], now, photo, title = "" }: Subject,
  shop: Shop,
): Promise<Section> => {
  const inDefault = inLocale(shop.locale);
  const names = new Map([
    ...shop.stores.map(({ id, name }) => [`store:${id}`, name] as const),
    ...shop.priceLists.flatMap(({ name, storeIds }) =>
      storeIds.map((id) => [`prices:${id}`, name] as const),
    ),
    ...namesIn(now, inDefault),
  ]);
  const missing = Map.groupBy(
    idsIn(args).filter(([kind, id]) => !names.has(`${kind}:${id}`)),
    ([kind]) => kind,
  );
  const found = await Promise.all(
    [...missing].map(
      async ([kind, ids]) =>
        (await LOOKUPS[kind]?.([...new Set(ids.map(([, id]) => id))], shop)) ??
        [],
    ),
  );
  for (const [key, name] of found.flat()) {
    names.set(key, name);
  }
  const sold = args.currency ?? now?.currency;
  return {
    changes: [
      ...changes,
      ...fieldsChanges(args, {
        currency: isCurrency(sold) ? sold : undefined,
        currencyNow: isCurrency(now?.currency) ? now.currency : undefined,
        dimension: isDimension(now?.dimension) ? now.dimension : undefined,
        known: {
          currencyOf: (storeId) =>
            shop.stores.find(({ id }) => id === storeId)?.currency,
          dimensionOf: (stockId) => {
            const dimension = names.get(`dimension:${stockId}`);
            return isDimension(dimension) ? dimension : undefined;
          },
          inDefault,
          nameOf: (kind, id) => names.get(`${kind}:${id}`),
          photo: (ref) => photoAt(shop.photos, ref),
        },
        now,
        path: [],
      }),
    ],
    photo,
    title,
  };
};

const NEEDS_TEXTS = ["update", "delete"];

const bulk = async (args: Fields, shop: Shop) => {
  const products = Array.isArray(args.products)
    ? args.products.filter(isFields)
    : [];
  const ids = products.map(({ id }) => words(id));
  const { data: listed } = await api.products.get({
    query: { ids, locale: shop.locale, take: PRODUCTS_AT_ONCE },
  });
  return await Promise.all(
    products.map(async (sent) => {
      const rewrites =
        "variants" in sent ||
        NEEDS_TEXTS.some((edit) => edit in texts(sent.translations));
      const row = listed?.find(({ id }) => id === sent.id);
      const subject =
        rewrites || !row
          ? await product(sent, shop)
          : {
              args: without(sent, "id"),
              now: { ...row, name: undefined },
              photo: row.img ?? undefined,
              title: row.name,
            };
      return await shownFor(subject, shop);
    }),
  );
};

export const readChanges = async (
  toolName: string,
  sent: unknown,
  shop: Shop,
): Promise<Section[]> => {
  const parsed = parsedDeep(sent);
  const args = isFields(parsed) ? parsed : {};
  if (toolName === "update_products") {
    return await bulk(args, shop);
  }
  const subject = await (READERS[toolName] ?? created)(args, shop);
  return [await shownFor(subject, shop)];
};
