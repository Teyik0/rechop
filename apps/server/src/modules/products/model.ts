import type { UnwrapSchema } from "elysia";

import {
  locationId,
  quantityPerUnit,
  stockAmount,
  stockDimension,
  stockEdit,
  stockFields,
  stockResult,
  stockState,
} from "../inventories/model";
import {
  localeCode,
  localized,
  textEdits,
  textTranslations,
  translated,
  translation,
  translationEdits,
  translationList,
} from "../locales/model";
import { MAX_PRICE } from "../price-lists/constants";
import { currency, priceEdits, priceMap, prices } from "../price-lists/model";
import {
  imageResult,
  MAX_ATTRIBUTES,
  MAX_FILTER_VALUES,
  nameLowerPatternWithNumber,
  repeated,
  skip,
  t,
  take,
  uuid,
  WORD,
} from "../shared";

export const MAX_IMAGES_PER_PRODUCT = 10;
export const MAX_BULK_PRODUCTS = 100;
const MAX_OPERATIONS = 100;
export const MAX_BUNDLE_SLOTS = 20;
export const MAX_SLOT_QUANTITY = 100;
export const MAX_SLOT_OPTIONS = 20;
export const MAX_PICKABLE_VARIANTS = 100;
export const INLINE_PICKS = 12;
const MAX_DESCRIPTION = 5000;

const bundleOnly = t.Boolean({
  description:
    "Sold only inside packs: hidden from the store and refused alone in the cart.",
});

const productName = t.String({
  pattern: `^(?!new$)${WORD}(?: ${WORD})*$`,
  minLength: 3,
  maxLength: 100,
  error:
    "Use 3 to 100 lowercase letters, with single spaces between words. A product cannot be named new.",
});

const productDescription = t.String({
  pattern: "\\S",
  maxLength: MAX_DESCRIPTION,
  error: `Write a description, up to ${MAX_DESCRIPTION} characters.`,
});

export const productTranslation = t.ObjectClosed({
  name: productName,
  description: productDescription,
});
export type productTranslation = UnwrapSchema<typeof productTranslation>;

const productTranslationCreate = translation({
  name: productName,
  description: productDescription,
});

export const productTranslationEdits = translationEdits(
  productTranslationCreate,
  translation({
    name: t.Optional(productName),
    description: t.Optional(productDescription),
  }),
);
export type productTranslationEdits = UnwrapSchema<
  typeof productTranslationEdits
>;

const stockRef = t.String({
  minLength: 1,
  maxLength: 64,
  description:
    "Key chosen by the client to link variants to a stock created in this same request. Never stored",
});

export const variantSku = t.String({
  minLength: 3,
  error: "Use 3 characters or more.",
});

const inventoryCreate = t.ObjectClosed({
  ref: stockRef,
  ...stockFields,
});

export const inventoryOperations = t.IdOperations("Stock", {
  create: t.OptionalArray(inventoryCreate, MAX_OPERATIONS),
  update: t.OptionalArray(t.Edit(stockEdit), MAX_OPERATIONS),
  delete: t.OptionalArray(uuid, MAX_OPERATIONS),
  release: t.OptionalArray(uuid, MAX_OPERATIONS),
});
export type inventoryOperations = UnwrapSchema<typeof inventoryOperations>;

const stockLink = t.Union([
  t.ObjectClosed({ inventoryId: uuid, quantityPerUnit }),
  t.ObjectClosed({ ref: stockRef, quantityPerUnit }),
]);
export type stockLink = UnwrapSchema<typeof stockLink>;
const variantStock = t.Nullable(
  t.Array(stockLink, { minItems: 1, maxItems: MAX_OPERATIONS }),
);

export const stockKey = (link: stockLink) =>
  "ref" in link ? link.ref : link.inventoryId;

export const stockRefsProblem = (
  declared: { ref: string }[] = [],
  variants: { stock?: stockLink[] | null }[] = [],
) => {
  const refs = declared.map(({ ref }) => ref);
  const used = new Set(
    variants.flatMap(({ stock }) =>
      (stock ?? []).flatMap((link) => ("ref" in link ? [link.ref] : [])),
    ),
  );
  const twice = repeated(refs);
  if (twice) {
    return `Stock ref "${twice}" is declared twice`;
  }
  const unknown = [...used].find((ref) => !refs.includes(ref));
  if (unknown) {
    return `Stock ref "${unknown}" is used by a variant but not declared in inventories`;
  }
  const unused = refs.find((ref) => !used.has(ref));
  if (unused) {
    return `Stock ref "${unused}" is declared but no variant draws from it`;
  }
  if (
    variants.some(
      ({ stock }) =>
        new Set(stock?.map(stockKey)).size !== (stock ?? []).length,
    )
  ) {
    return "A variant links to the same stock twice";
  }
  return "";
};

export const productKind = t.Union([t.Literal("SINGLE"), t.Literal("BUNDLE")]);
export type productKind = UnwrapSchema<typeof productKind>;

export const productStatus = t.Union(
  [t.Literal("DRAFT"), t.Literal("PUBLISHED"), t.Literal("ARCHIVED")],
  {
    additionalProperties: false,
  },
);
export type productStatus = UnwrapSchema<typeof productStatus>;

export const getQuery = t.ObjectClosed({
  locale: localeCode,
  name: t.Optional(t.String({ maxLength: 100 })),
  skip,
  take: take(25),
  status: t.Optional(productStatus),
  kind: t.Optional(productKind),
  categories: t.Optional(t.Array(uuid, { maxItems: MAX_FILTER_VALUES })),
  ids: t.Optional(
    t.Array(uuid, {
      maxItems: MAX_FILTER_VALUES,
      description: "Only these products, like the ones a pack holds.",
    }),
  ),
  collection: t.Optional(t.String()),
  untranslated: t.Optional(localeCode),
  stock: t.Optional(
    t.Union([t.Literal("low"), t.Literal("out"), t.Literal("untracked")], {
      description:
        "low or out keeps the products at that stock level: the level of the store in storeId, among the products it sells, or of every location without storeId. untracked keeps those that count no stock, always available.",
    }),
  ),
  bundleOnly: t.Optional(
    t.Union([t.Literal("some"), t.Literal("unsold")], {
      description:
        "Admins only. some: products with a variant sold only inside packs. unsold: products with such a variant that no published pack holds.",
    }),
  ),
  storeId: t.Optional(
    t.String({
      format: "uuid",
      description:
        "Admins only. Reads each product as this store sells it: priceMin and priceMax in the store's currency, null without it, and the stock its locations hold. Needed to sort by priceMin or priceMax.",
    }),
  ),
  assortment: t.Optional(
    t.Union([t.Literal("in"), t.Literal("out")], {
      description:
        "Admins only, with storeId. in keeps the products that store's assortment carries, out the ones it leaves out, whether or not it prices them.",
    }),
  ),
  sortBy: t.Optional(
    t.Union([
      t.Literal("name"),
      t.Literal("createdAt"),
      t.Literal("updatedAt"),
      t.Literal("stock"),
      t.Literal("level"),
      t.Literal("priceMin"),
      t.Literal("priceMax"),
    ]),
  ),
  sortDir: t.Optional(t.Union([t.Literal("asc"), t.Literal("desc")])),
});
export type getQuery = UnwrapSchema<typeof getQuery>;

export const publicQuery = t.ObjectClosed({
  ...t.Pick(getQuery, [
    "locale",
    "name",
    "skip",
    "take",
    "kind",
    "categories",
    "ids",
    "collection",
    "sortDir",
  ]).properties,
  sortBy: t.Optional(
    t.Union([
      t.Literal("name"),
      t.Literal("createdAt"),
      t.Literal("updatedAt"),
      t.Literal("priceMin"),
      t.Literal("priceMax"),
    ]),
  ),
});
export type publicQuery = UnwrapSchema<typeof publicQuery>;
export const commentsQuery = t.ObjectClosed({
  skip,
  take: take(15, 50),
});
export type commentsQuery = UnwrapSchema<typeof commentsQuery>;
export const picksQuery = t.ObjectClosed({
  locale: localeCode,
  cursor: t.Optional(
    t.String({
      pattern:
        "^[01]\\.[0-9]{1,9}\\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$",
      description: "The next of the page before. Omit it for the first page.",
    }),
  ),
  take: take(MAX_PICKABLE_VARIANTS, MAX_PICKABLE_VARIANTS),
});
export type picksQuery = UnwrapSchema<typeof picksQuery>;
export const countQuery = t.ObjectClosed({
  status: t.Optional(productStatus),
});
export type countQuery = UnwrapSchema<typeof countQuery>;
export const facetsQuery = t.Pick(
  getQuery,
  [
    "locale",
    "name",
    "categories",
    "status",
    "kind",
    "stock",
    "bundleOnly",
    "storeId",
    "assortment",
  ],
  { additionalProperties: false },
);
export type facetsQuery = UnwrapSchema<typeof facetsQuery>;

export const facets = t.ObjectClosed({
  status: t.ObjectClosed({
    ALL: t.Integer(),
    PUBLISHED: t.Integer(),
    DRAFT: t.Integer(),
    ARCHIVED: t.Integer(),
  }),
  kind: t.ObjectClosed(
    { ALL: t.Integer(), SINGLE: t.Integer(), BUNDLE: t.Integer() },
    { description: "Products and packs matching every other filter." },
  ),
  stock: t.ObjectClosed({
    low: t.Integer(),
    out: t.Integer(),
    untracked: t.Integer(),
  }),
  category: t.Record(t.String(), t.Integer()),
  stats: t.ObjectClosed({
    all: t.Integer(),
    published: t.Integer(),
    draft: t.Integer(),
    low: t.Integer(),
    out: t.Integer(),
  }),
  preparing: t.Boolean({
    description:
      "true while the stock of the store in storeId is being recounted, after its locations, stock pool or prices changed: low, out, the stock filter and the stock sort may be late for a few seconds. Badges and quantities are always exact.",
  }),
});
export type facets = UnwrapSchema<typeof facets>;

const imagePosition = t.Integer({
  minimum: 0,
  maximum: MAX_IMAGES_PER_PRODUCT - 1,
});

const imageFile = t.File({ type: "image/*", maxSize: "7m" });

export const imageCreate = t.ObjectClosed({
  file: imageFile,
  position: imagePosition,
});

export const imageOperations = t.CrudOperations(
  "Image",
  imageCreate,
  t.Edit({
    file: t.Optional(imageFile),
    position: t.Optional(imagePosition),
  }),
  MAX_IMAGES_PER_PRODUCT,
);
export type imageOperations = UnwrapSchema<typeof imageOperations>;

export const variantCreate = t.ObjectClosed({
  prices,
  sku: t.Optional(variantSku),
  attributeValueIds: t.Array(uuid, { maxItems: MAX_ATTRIBUTES }),
  stock: variantStock,
  bundleOnly: t.Optional(bundleOnly),
});

const variantEdit = t.Edit({
  prices: t.Optional(priceEdits),
  sku: t.Optional(variantSku),
  attributeValueIds: t.Optional(t.Array(uuid, { maxItems: MAX_ATTRIBUTES })),
  stock: t.Optional(variantStock),
  bundleOnly: t.Optional(bundleOnly),
});

export const singleVariantOperations = t.CrudOperations(
  "Variant",
  variantCreate,
  variantEdit,
  MAX_OPERATIONS,
);
export type singleVariantOperations = UnwrapSchema<
  typeof singleVariantOperations
>;

const slotQuantity = t.Integer({ minimum: 1, maximum: MAX_SLOT_QUANTITY });

const priceDelta = t.Integer({
  minimum: 0,
  maximum: MAX_PRICE,
  description:
    "Added to the pack price for each item of the slot the customer takes from this option, in the smallest unit of the currency of the pack's price lists: a pack that carries one is priced in lists of a single currency. 0 when omitted.",
});

export const slotOption = t.Union([
  t.ObjectClosed({ variantId: uuid, priceDelta: t.Optional(priceDelta) }),
  t.ObjectClosed({ inventoryId: uuid, priceDelta: t.Optional(priceDelta) }),
  t.ObjectClosed(
    { collectionId: uuid, priceDelta: t.Optional(priceDelta) },
    {
      description:
        "Any variant of the published single products of this collection, bundleOnly ones included.",
    },
  ),
]);
export type slotOption = UnwrapSchema<typeof slotOption>;

const slotOptions = t.Array(slotOption, {
  minItems: 1,
  maxItems: MAX_SLOT_OPTIONS,
  description:
    "What the customer may put in the slot, each target once: a variant of a single product, a stock such as a gift box, or a collection. One variant or stock alone makes a fixed slot; more options, or a collection, let the customer choose.",
});

const slotCreate = t.ObjectClosed({
  quantity: slotQuantity,
  options: slotOptions,
});

export const optionOperations = t.CrudOperations(
  "Option",
  slotOption,
  t.Edit({ priceDelta: t.Optional(priceDelta) }),
  MAX_SLOT_OPTIONS,
  `A slot keeps 1 to ${MAX_SLOT_OPTIONS} options, each target once. An update changes only priceDelta: to change what an option holds, delete it and create another.`,
);
export type optionOperations = UnwrapSchema<typeof optionOperations>;

export const slotOperations = t.CrudOperations(
  "Slot",
  slotCreate,
  t.Edit({
    quantity: t.Optional(slotQuantity),
    options: t.Optional(optionOperations),
  }),
  MAX_BUNDLE_SLOTS,
  "A pack variant keeps at least one slot.",
);
export type slotOperations = UnwrapSchema<typeof slotOperations>;

export const bundleVariantCreate = t.ObjectClosed({
  prices,
  sku: t.Optional(variantSku),
  names: textTranslations(nameLowerPatternWithNumber),
  slots: t.Array(slotCreate, { minItems: 1, maxItems: MAX_BUNDLE_SLOTS }),
});
export type bundleVariantCreate = UnwrapSchema<typeof bundleVariantCreate>;

const bundleVariantEdit = t.Edit({
  prices: t.Optional(priceEdits),
  sku: t.Optional(variantSku),
  names: t.Optional(textEdits(nameLowerPatternWithNumber)),
  slots: t.Optional(slotOperations),
  slotIds: t.Optional(
    t.Array(uuid, {
      uniqueItems: true,
      maxItems: MAX_BUNDLE_SLOTS,
      description:
        "The display order, replaced whole: every slot the variant keeps after slots.delete, each once. Slots created in the same edit go after them, in the order sent.",
    }),
  ),
});

export const bundleVariantOperations = t.CrudOperations(
  "Variant",
  bundleVariantCreate,
  bundleVariantEdit,
  MAX_OPERATIONS,
);
export type bundleVariantOperations = UnwrapSchema<
  typeof bundleVariantOperations
>;

export const variantOperations = t.CrudOperations(
  "Variant",
  t.Union([variantCreate, bundleVariantCreate]),
  t.Union([variantEdit, bundleVariantEdit]),
  MAX_OPERATIONS,
  "A single product's variants take attributeValueIds, stock and bundleOnly; a pack's take names and slots.",
);
export type variantOperations = UnwrapSchema<typeof variantOperations>;

const productCreate = {
  translations: translationList(productTranslationCreate),
  status: productStatus,
  images: t.Refine(
    t.Array(imageCreate, {
      minItems: 1,
      maxItems: MAX_IMAGES_PER_PRODUCT,
      description: "Positions are 0 to n-1, each used once.",
      error: `Add 1 to ${MAX_IMAGES_PER_PRODUCT} images: the first is the cover.`,
    }),
    (images) =>
      images
        .map(({ position }) => position)
        .toSorted((a, b) => a - b)
        .every((position, index) => position === index),
    () => "Image positions must be 0 to n-1, each used once",
  ),
  collectionIds: t.Optional(
    t.Array(uuid, { uniqueItems: true, maxItems: MAX_OPERATIONS }),
  ),
};

export const singlePostBody = t.Refine(
  t.ObjectClosed(
    {
      kind: t.Optional(t.Literal("SINGLE")),
      ...productCreate,
      categoryId: uuid,
      locationId,
      inventories: t.Optional(
        t.Array(inventoryCreate, { minItems: 1, maxItems: MAX_OPERATIONS }),
      ),
      variants: t.Array(variantCreate, {
        minItems: 1,
        maxItems: MAX_OPERATIONS,
        error: `Add 1 to ${MAX_OPERATIONS} variants.`,
      }),
    },
    {
      description:
        "Every stock ref in inventories is declared once and used by a variant; every ref a variant uses is declared; a variant links to each stock once.",
    },
  ),
  ({ inventories, variants }) => !stockRefsProblem(inventories, variants),
  ({ inventories, variants }) => stockRefsProblem(inventories, variants),
);
export type singlePostBody = UnwrapSchema<typeof singlePostBody>;

export const bundlePostBody = t.ObjectClosed(
  {
    kind: t.Literal("BUNDLE"),
    ...productCreate,
    variants: t.Array(bundleVariantCreate, {
      minItems: 1,
      maxItems: MAX_OPERATIONS,
      error: `Add 1 to ${MAX_OPERATIONS} variants.`,
    }),
  },
  {
    description:
      "A pack has no category and no stock of its own: each variant lists its slots, and draws on the stock of what each slot holds.",
  },
);
export type bundlePostBody = UnwrapSchema<typeof bundlePostBody>;

export const postBody = t.Union([singlePostBody, bundlePostBody]);
export type postBody = UnwrapSchema<typeof postBody>;
const patchRefsProblem = ({
  inventories,
  variants,
}: {
  inventories?: inventoryOperations;
  variants?: variantOperations;
}) =>
  stockRefsProblem(inventories?.create, [
    ...(variants?.create ?? []).flatMap((variant) =>
      "stock" in variant ? [variant] : [],
    ),
    ...(variants?.update ?? []).flatMap((variant) =>
      "stock" in variant ? [{ stock: variant.stock }] : [],
    ),
  ]);
export const patchBody = t.Refine(
  t.ObjectClosed(
    {
      translations: t.Optional(productTranslationEdits),
      status: t.Optional(productStatus),
      categoryId: t.Optional(uuid),
      locationId,
      inventories: t.Optional(inventoryOperations),
      images: t.Optional(imageOperations),
      variants: t.Optional(variantOperations),
      collections: t.Optional(t.References("Collection")),
    },
    {
      description:
        "Every stock ref in inventories is declared once and used by a variant; every ref a variant uses is declared; a variant links to each stock once.",
    },
  ),
  (body) => !patchRefsProblem(body),
  patchRefsProblem,
);
export type patchBody = UnwrapSchema<typeof patchBody>;

const bulkVariants = t.IdOperations(
  "Variant",
  {
    update: t.OptionalArray(
      t.ObjectClosed({
        id: uuid,
        names: textEdits(nameLowerPatternWithNumber),
      }),
      MAX_OPERATIONS,
    ),
  },
  "Only a pack's variants, and only their names.",
);
export type bulkVariants = UnwrapSchema<typeof bulkVariants>;

const bulkProduct = t.ObjectClosed(
  {
    id: uuid,
    version: t.Integer({ minimum: 1, maximum: 2_147_483_647 }),
    translations: t.Optional(productTranslationEdits),
    status: t.Optional(productStatus),
    collections: t.Optional(t.References("Collection")),
    variants: t.Optional(bulkVariants),
  },
  { minProperties: 3 },
);

export const bulkPatchBody = t.Refine(
  t.ObjectClosed({
    products: t.Array(bulkProduct, {
      minItems: 1,
      maxItems: MAX_BULK_PRODUCTS,
      description: "Each product at most once.",
    }),
  }),
  ({ products }) => !repeated(products.map(({ id }) => id)),
  ({ products }) =>
    `Product ${repeated(products.map(({ id }) => id))} is sent twice: send it once.`,
);
export type bulkPatchBody = UnwrapSchema<typeof bulkPatchBody>;

export const bulkPatchResult = t.ObjectClosed({
  count: t.Integer(),
  products: t.Array(t.ObjectClosed({ id: uuid, version: t.Integer() }), {
    maxItems: MAX_BULK_PRODUCTS,
  }),
});

export const bulkProblem = t.ObjectClosed({
  id: uuid,
  name: t.Optional(t.String()),
  code: t.String(),
  detail: t.String(),
  version: t.Optional(t.Integer()),
});
export type bulkProblem = UnwrapSchema<typeof bulkProblem>;

const productColumns = {
  id: uuid,
  status: productStatus,
  kind: productKind,
  stockState,
  stockDimension: t.Nullable(stockDimension),
  totalStock: t.Nullable(t.Integer({ minimum: 0 })),
  stockCount: t.Integer(),
  variantCount: t.Integer(),
  version: t.Integer(),
  createdAt: t.Date(),
  updatedAt: t.Date(),
};

export const productListItem = t.ObjectClosed({
  ...productColumns,
  stockState: t.Nullable(stockState, {
    description:
      "in, low or out, from every location. With storeId, what that store can sell from the locations of its stock pool, over the variants it prices; null when it does not sell the product: not carried, or no price.",
  }),
  categoryId: t.Nullable(uuid),
  name: t.String(),
  slug: t.String(),
  description: t.String(),
  lowestStock: t.Nullable(
    t.ObjectClosed({
      available: stockAmount,
      lowStockAt: stockAmount,
      dimension: stockDimension,
    }),
  ),
  img: t.Nullable(t.String()),
  imgMedium: t.Nullable(t.String()),
  pieces: t.Nullable(
    t.Integer({
      description:
        "Items in the smallest variant of a pack, all its slots' quantities added up; null for a single product.",
    }),
  ),
  carried: t.Nullable(
    t.Boolean({
      description:
        "Whether the assortment of the store in storeId carries this product; null without storeId. The store sells it when it is carried and priced.",
    }),
  ),
  priceMin: t.Nullable(
    t.Integer({
      description:
        "Lowest price the price list of the store in storeId gives this product; null without storeId, or when the list prices none of its variants.",
    }),
  ),
  priceMax: t.Nullable(
    t.Integer({
      description:
        "Highest price the price list of the store in storeId gives this product; null without storeId, or when the list prices none of its variants.",
    }),
  ),
  bundleOnlyCount: t.Integer({
    description: "Variants sold only inside packs.",
  }),
  unsoldCount: t.Integer({
    description:
      "Variants sold only inside packs that no published pack holds: nobody can buy them.",
  }),
});
export type productListItem = UnwrapSchema<typeof productListItem>;

type Text = typeof translated | ReturnType<typeof t.String>;

const variantValues = <T extends Text>(text: T) =>
  t.ArrayUnbounded(
    t.ObjectClosed({ id: uuid, value: text, attributeId: uuid }),
  );

const categoryTree = <T extends Text>(text: T) =>
  t.ObjectClosed({
    id: uuid,
    name: text,
    attributes: t.ArrayUnbounded(
      t.ObjectClosed({
        id: uuid,
        name: text,
        values: t.ArrayUnbounded(t.ObjectClosed({ id: uuid, value: text })),
      }),
    ),
  });

const holder = t.ObjectClosed({
  id: uuid,
  status: productStatus,
  translations: localized(
    t.ObjectClosed({ name: t.String(), slug: t.String() }),
  ),
});

const variantResult = t.ObjectClosed({
  id: uuid,
  sku: t.Nullable(t.String()),
  prices: priceMap,
  available: t.Nullable(stockAmount),
  stockState,
  stock: t.Nullable(
    t.Array(t.ObjectClosed({ inventoryId: uuid, quantityPerUnit }), {
      minItems: 1,
      maxItems: MAX_OPERATIONS,
    }),
  ),
  attributeValues: variantValues(translated),
  bundleOnly,
  bundles: t.ArrayUnbounded(holder, {
    description:
      "Packs holding this variant, in any status: those naming it in a slot, and those offering a collection of its product while the product is published. A bundleOnly variant that no PUBLISHED pack holds cannot be bought.",
  }),
});

const productTexts = localized(
  t.ObjectClosed({
    name: t.String(),
    slug: t.String(),
    description: t.String(),
  }),
);

export const singleResult = t.ObjectClosed({
  ...productColumns,
  kind: t.Literal("SINGLE"),
  categoryId: uuid,
  translations: productTexts,
  category: categoryTree(translated),
  images: t.ArrayUnbounded(imageResult),
  inventories: t.ArrayUnbounded(stockResult),
  variants: t.ArrayUnbounded(variantResult),
  collectionIds: t.ArrayUnbounded(uuid),
});
export type singleResult = UnwrapSchema<typeof singleResult>;

const listPrice = t.Nullable(
  t.Integer({
    description:
      "In the store's currency, or null when the store does not price it.",
  }),
);

const pickFields = <T extends Text>(text: T) => ({
  variantId: uuid,
  productId: uuid,
  productName: text,
  productSlug: text,
  productStatus,
  productImage: t.Nullable(
    t.String({ description: "The product's cover thumbnail." }),
  ),
  label: t.Nullable(text),
  sku: t.Nullable(t.String()),
});

const adminPick = t.ObjectClosed({
  ...pickFields(translated),
  prices: priceMap,
  stockState,
});
const shopPick = t.ObjectClosed({
  ...pickFields(t.String()),
  price: listPrice,
  stockState,
});

const optionPrice = { priceDelta: t.Integer() };

const adminComponent = t.ObjectClosed({
  id: uuid,
  ...adminPick.properties,
  ...optionPrice,
});
const shopComponent = t.ObjectClosed({
  id: uuid,
  ...shopPick.properties,
  ...optionPrice,
});

const stockOption = t.ObjectClosed({
  id: uuid,
  inventoryId: uuid,
  inventoryName: t.String(),
  ...optionPrice,
  stockState,
});

const publicStockOption = t.ObjectClosed(
  { id: uuid, name: t.String(), ...optionPrice, stockState },
  {
    description:
      "A stock such as a gift box, by the name the order lines show.",
  },
);

const cheapestDescription =
  "The price of the cheapest variant the customer may pick, over the whole collection";

const adminCheapest = t.Record(t.String({ format: "uuid" }), t.Integer(), {
  description: `${cheapestDescription}, by store id; a store missing here prices none of them.`,
});
const shopCheapest = t.Nullable(
  t.Integer({
    description: `${cheapestDescription}; null when none is eligible or priced in this store.`,
  }),
);

const collectionOption = <
  T extends Text,
  P extends typeof adminPick | typeof shopPick,
  C extends typeof adminCheapest | typeof shopCheapest,
>(
  text: T,
  pick: P,
  cheapest: C,
) =>
  t.ObjectClosed(
    {
      id: uuid,
      collectionId: uuid,
      collectionName: text,
      ...optionPrice,
      cheapestPrice: cheapest,
      variants: t.Array(pick, {
        maxItems: INLINE_PICKS,
        description: `What the customer may pick: the variants of the published single products of the collection, bundle-only ones included, those in stock first, then in collection order, the first ${INLINE_PICKS} only: page through all of them with GET /products/{id}/picks/{optionId} (list_option_picks).`,
      }),
    },
    { description: "Any variant of a collection." },
  );

const picksPage = <P extends typeof adminPick | typeof shopPick>(pick: P) =>
  t.ObjectClosed({
    picks: t.Array(pick, {
      maxItems: MAX_PICKABLE_VARIANTS,
      description:
        "What the customer may pick in a collection option, in the order of its inline variants: those in stock first, then in collection order, then by variant id.",
    }),
    next: t.Nullable(
      t.String({
        description:
          "Pass it as cursor to read the next page, or null on the last one.",
      }),
    ),
  });

export const picksResult = picksPage(adminPick);
export type picksResult = UnwrapSchema<typeof picksResult>;
export const publicPicksResult = picksPage(shopPick);

export const MAX_COMPONENT_HITS = 10;
export const componentsQuery = t.Union([
  t.ObjectClosed({
    q: t.String({
      minLength: 1,
      maxLength: 100,
      description:
        'Part of a stock name or a collection name. Variants match when every word is part of their product\'s name in any language, their SKU or one of their attribute values, such as "cumin 100g".',
    }),
    skip,
  }),
  t.ObjectClosed({
    ids: t.Array(uuid, {
      minItems: 1,
      maxItems: MAX_COMPONENT_HITS,
      uniqueItems: true,
      description:
        "Variant, stock or collection ids from an earlier search, to read them again.",
    }),
  }),
]);
export type componentsQuery = UnwrapSchema<typeof componentsQuery>;

export const componentsResult = t.ObjectClosed({
  variants: t.Array(
    t.ObjectClosed({
      ...adminPick.properties,
      available: t.Nullable(stockAmount, {
        description:
          "Units its stock can sell now, or null when no stock limits it.",
      }),
    }),
    {
      maxItems: MAX_COMPONENT_HITS,
      description:
        "Variants of draft or published single products: archived products and packs never go in a pack.",
    },
  ),
  stocks: t.Array(
    t.ObjectClosed({
      inventoryId: uuid,
      name: t.String(),
      owner: t.Nullable(translated, {
        description:
          "The product owning the stock, or null for a shared stock such as packaging.",
      }),
      available: stockAmount,
      stockState,
    }),
    { maxItems: MAX_COMPONENT_HITS },
  ),
  collections: t.Array(
    t.ObjectClosed({ collectionId: uuid, name: translated }),
    { maxItems: MAX_COMPONENT_HITS },
  ),
  more: t.Boolean({
    description: `True when a list holds more matches: search again with skip raised by ${MAX_COMPONENT_HITS} to read them.`,
  }),
});
export type componentsResult = UnwrapSchema<typeof componentsResult>;

const bundleSlots = <O extends Parameters<typeof t.ArrayUnbounded>[0]>(
  options: O,
) =>
  t.ArrayUnbounded(
    t.ObjectClosed({
      id: uuid,
      quantity: t.Integer(),
      position: t.Integer(),
      options: t.ArrayUnbounded(options),
    }),
  );

const fromPriceDescription =
  "The lowest price the customer can pay: price plus, for each slot, its cheapest priceDelta times its quantity";
const valueDescription =
  "What the contents cost bought apart: each component price times its slot quantity, the cheapest one a slot offers. Unknown when a slot has no component priced in the store. Read only";

const bundleVariantResult = t.ObjectClosed({
  id: uuid,
  sku: t.Nullable(t.String()),
  prices: priceMap,
  available: t.Nullable(stockAmount, {
    description:
      "How many can be sold now: the ready-made packs plus how many the item stocks can make, or null when no stock limits it or when a slot lets the customer choose.",
  }),
  ready: t.Nullable(stockAmount, {
    description:
      "Packs assembled ahead with assemble_packs and not yet sold, or null when this variant was never assembled.",
  }),
  stockState,
  choice: t.Boolean({
    description:
      "A slot lets the customer choose: it has more than one option, or a collection.",
  }),
  fromPrice: t.Record(t.String({ format: "uuid" }), t.Integer(), {
    description: `${fromPriceDescription}, by store id, for each store that prices the pack.`,
  }),
  value: t.Record(t.String({ format: "uuid" }), t.Integer(), {
    description: `${valueDescription}, by store id, for each store that prices the pack and every one of its slots.`,
  }),
  names: translated,
  slots: bundleSlots(
    t.Union([
      adminComponent,
      stockOption,
      collectionOption(translated, adminPick, adminCheapest),
    ]),
  ),
});

export const bundleResult = t.ObjectClosed({
  ...productColumns,
  kind: t.Literal("BUNDLE"),
  categoryId: t.Null(),
  translations: productTexts,
  category: t.Null(),
  images: t.ArrayUnbounded(imageResult),
  variants: t.ArrayUnbounded(bundleVariantResult),
  collectionIds: t.ArrayUnbounded(uuid),
});
export type bundleResult = UnwrapSchema<typeof bundleResult>;

export const productResult = t.Union([singleResult, bundleResult]);
export type productResult = UnwrapSchema<typeof productResult>;

const STOCK_COUNTS = [
  "totalStock",
  "stockCount",
  "stockDimension",
  "version",
] as const;

const shopPrices = {
  priceMin: t.Nullable(
    t.Integer({
      description:
        "The lowest price of the variants this store sells alone, in its currency.",
    }),
  ),
  priceMax: t.Nullable(t.Integer()),
};

export const publicListItem = t.ObjectClosed({
  ...t.Omit(productListItem, [
    ...STOCK_COUNTS,
    "lowestStock",
    "bundleOnlyCount",
    "unsoldCount",
    "carried",
  ]).properties,
  stockState,
  ...shopPrices,
});
export type publicListItem = UnwrapSchema<typeof publicListItem>;
const publicTexts = {
  name: t.String(),
  slug: t.String(),
  description: t.String(),
};

const shopVariantPrice = {
  price: t.Integer({ description: "In the store's currency." }),
  currency,
};

export const publicSingleResult = t.ObjectClosed({
  ...t.Omit(singleResult, [
    ...STOCK_COUNTS,
    "translations",
    "category",
    "inventories",
    "variants",
  ]).properties,
  ...publicTexts,
  ...shopPrices,
  category: categoryTree(t.String()),
  variants: t.ArrayUnbounded(
    t.ObjectClosed({
      ...t.Omit(variantResult, [
        "prices",
        "available",
        "stock",
        "attributeValues",
        "bundleOnly",
        "bundles",
      ]).properties,
      ...shopVariantPrice,
      attributeValues: variantValues(t.String()),
    }),
    {
      description:
        "Variants this store sells on their own, at its prices. Empty when the product is sold only inside the packs in bundles.",
    },
  ),
  bundles: t.ArrayUnbounded(
    t.ObjectClosed({ id: uuid, name: t.String(), slug: t.String() }),
    {
      description:
        "Published packs that hold this product, in a slot or through a collection they offer.",
    },
  ),
});
export type publicSingleResult = UnwrapSchema<typeof publicSingleResult>;

export const publicBundleResult = t.ObjectClosed({
  ...t.Omit(bundleResult, [...STOCK_COUNTS, "translations", "variants"])
    .properties,
  ...publicTexts,
  ...shopPrices,
  variants: t.ArrayUnbounded(
    t.ObjectClosed({
      ...t.Omit(bundleVariantResult, [
        "prices",
        "available",
        "ready",
        "fromPrice",
        "value",
        "names",
        "slots",
      ]).properties,
      ...shopVariantPrice,
      fromPrice: t.Integer({ description: `${fromPriceDescription}.` }),
      value: t.Nullable(t.Integer({ description: `${valueDescription}.` })),
      name: t.String(),
      slots: bundleSlots(
        t.Union([
          shopComponent,
          publicStockOption,
          collectionOption(t.String(), shopPick, shopCheapest),
        ]),
      ),
    }),
    { description: "Pack variants this store sells, at its prices." },
  ),
});

export const publicProductResult = t.Union([
  publicSingleResult,
  publicBundleResult,
]);
export type publicProductResult = UnwrapSchema<typeof publicProductResult>;

export const commentsResult = t.ObjectClosed({
  comments: t.ArrayUnbounded(
    t.ObjectClosed({
      id: t.String(),
      text: t.String(),
      createdAt: t.Date(),
      user: t.Nullable(t.ObjectClosed({ name: t.Nullable(t.String()) })),
    }),
  ),
  total: t.Integer(),
});
export type commentsResult = UnwrapSchema<typeof commentsResult>;

export const subError = t.Object({
  code: t.Union([
    t.Literal("PRODUCT_IMAGE_REQUIRED"),
    t.Literal("ATTRIBUTE_VALUE_NOT_IN_CATEGORY"),
    t.Literal("ATTRIBUTE_VALUED_TWICE"),
    t.Literal("VARIANT_COUNT_OUT_OF_RANGE"),
    t.Literal("DUPLICATE_VARIANT_COMBINATION"),
    t.Literal("VARIANT_ATTRIBUTES_MISMATCH"),
  ]),
  message: t.String(),
  field: t.String(),
});
export type subError = UnwrapSchema<typeof subError>;
