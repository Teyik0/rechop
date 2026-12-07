import type { UnwrapSchema } from "elysia";
import { t } from "elysia";

import {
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
  translated,
  translation,
  translationEdits,
  translationList,
} from "../locales/model";
import { imageResult, onceEach, skip, take, uuid, WORD } from "../shared";

export const MAX_IMAGES_PER_PRODUCT = 10;
export const MAX_BULK_PRODUCTS = 100;
const MAX_DESCRIPTION = 5000;

const productName = t.String({
  pattern: `^(?!new$)${WORD}(?: ${WORD})*$`,
  minLength: 3,
  maxLength: 100,
  error:
    "Use 3 to 100 lowercase letters, with single spaces between words. A product cannot be named new.",
});

const productDescription = t.String({
  minLength: 1,
  maxLength: MAX_DESCRIPTION,
  error: `Use 1 to ${MAX_DESCRIPTION} characters.`,
});

export const productTranslation = t.Object(
  { name: productName, description: productDescription },
  { additionalProperties: false },
);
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

export const currency = t.Literal("EUR");
export type currency = UnwrapSchema<typeof currency>;

const stockRef = t.String({
  minLength: 1,
  maxLength: 64,
  description:
    "Key chosen by the client to link variants to a stock created in this same request. Never stored",
});

export const MAX_PRICE = 99_999_999;
const price = t.Integer({ minimum: 0, maximum: MAX_PRICE });

const inventoryCreate = t.Object(
  { ref: stockRef, ...stockFields },
  { additionalProperties: false },
);

export const inventoryOperations = t.Refine(
  t.Object(
    {
      create: t.Optional(t.Array(inventoryCreate, { minItems: 1 })),
      update: t.Optional(
        t.Array(
          t.Object(
            { id: uuid, ...stockEdit },
            { additionalProperties: false, minProperties: 2 },
          ),
          { minItems: 1 },
        ),
      ),
      delete: t.Optional(t.Array(uuid, { minItems: 1 })),
      release: t.Optional(t.Array(uuid, { minItems: 1 })),
    },
    { additionalProperties: false },
  ),
  ({ release = [], ...operations }) =>
    onceEach({
      ...operations,
      delete: [...(operations.delete ?? []), ...release],
    }),
  () => "A stock can only be updated, deleted or released once per request",
);
export type inventoryOperations = UnwrapSchema<typeof inventoryOperations>;

const stockLink = t.Union([
  t.Object(
    { inventoryId: uuid, quantityPerUnit },
    { additionalProperties: false },
  ),
  t.Object({ ref: stockRef, quantityPerUnit }, { additionalProperties: false }),
]);
export type stockLink = UnwrapSchema<typeof stockLink>;
const variantStock = t.Nullable(t.Array(stockLink, { minItems: 1 }));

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
  const repeated = refs.find((ref, index) => refs.indexOf(ref) !== index);
  if (repeated) {
    return `Stock ref "${repeated}" is declared twice`;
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

export const productStatus = t.Union(
  [t.Literal("DRAFT"), t.Literal("PUBLISHED"), t.Literal("ARCHIVED")],
  {
    additionalProperties: false,
  },
);
export type productStatus = UnwrapSchema<typeof productStatus>;

export const getQuery = t.Object(
  {
    locale: localeCode,
    name: t.Optional(t.String({ maxLength: 100 })),
    skip,
    take: take(25),
    status: t.Optional(productStatus),
    categories: t.Optional(t.Array(uuid)),
    collection: t.Optional(t.String()),
    untranslated: t.Optional(localeCode),
    stock: t.Optional(t.Union([t.Literal("low"), t.Literal("out")])),
    sortBy: t.Optional(
      t.Union([
        t.Literal("name"),
        t.Literal("createdAt"),
        t.Literal("updatedAt"),
        t.Literal("priceMin"),
        t.Literal("priceMax"),
        t.Literal("stock"),
        t.Literal("level"),
      ]),
    ),
    sortDir: t.Optional(t.Union([t.Literal("asc"), t.Literal("desc")])),
  },
  { additionalProperties: false },
);
export type getQuery = UnwrapSchema<typeof getQuery>;
export const commentsQuery = t.Object(
  {
    skip,
    take: take(15, 50),
  },
  { additionalProperties: false },
);
export type commentsQuery = UnwrapSchema<typeof commentsQuery>;
export const countQuery = t.Object(
  {
    status: t.Optional(productStatus),
  },
  { additionalProperties: false },
);
export type countQuery = UnwrapSchema<typeof countQuery>;
export const facetsQuery = t.Pick(
  getQuery,
  ["locale", "name", "categories", "status", "stock"],
  { additionalProperties: false },
);
export type facetsQuery = UnwrapSchema<typeof facetsQuery>;

export const facets = t.Object(
  {
    status: t.Object(
      {
        ALL: t.Integer(),
        PUBLISHED: t.Integer(),
        DRAFT: t.Integer(),
        ARCHIVED: t.Integer(),
      },
      { additionalProperties: false },
    ),
    stock: t.Object(
      { low: t.Integer(), out: t.Integer() },
      { additionalProperties: false },
    ),
    category: t.Record(t.String(), t.Integer()),
    stats: t.Object(
      {
        all: t.Integer(),
        published: t.Integer(),
        draft: t.Integer(),
        low: t.Integer(),
        out: t.Integer(),
      },
      { additionalProperties: false },
    ),
  },
  { additionalProperties: false },
);
export type facets = UnwrapSchema<typeof facets>;

const imagePosition = t.Integer({
  minimum: 0,
  maximum: MAX_IMAGES_PER_PRODUCT - 1,
});

export const imageCreate = t.Object(
  {
    file: t.File({ type: "image/*", maxSize: "7m" }),
    position: imagePosition,
  },
  { additionalProperties: false },
);

export const imageOperations = t.Refine(
  t.Object(
    {
      create: t.Optional(
        t.Array(imageCreate, {
          minItems: 1,
          maxItems: MAX_IMAGES_PER_PRODUCT,
        }),
      ),
      update: t.Optional(
        t.Array(
          t.Object(
            {
              id: uuid,
              file: t.Optional(t.File({ type: "image/*", maxSize: "7m" })),
              position: t.Optional(imagePosition),
            },
            { additionalProperties: false },
          ),
          { minItems: 1, maxItems: MAX_IMAGES_PER_PRODUCT },
        ),
      ),
      delete: t.Optional(t.Array(uuid, { minItems: 1 })),
    },
    { additionalProperties: false },
  ),
  onceEach,
  () => "An image can only be updated or deleted once per request",
);
export type imageOperations = UnwrapSchema<typeof imageOperations>;

const variantCreateBase = {
  price,
  sku: t.Optional(t.String({ minLength: 3 })),
  currency: t.Optional(currency),
  attributeValueIds: t.Array(uuid),
  stock: variantStock,
};

export const variantCreate = t.Object(variantCreateBase, {
  additionalProperties: false,
});

const variantUpdate = t.Object(
  {
    id: uuid,
    price: t.Optional(price),
    sku: t.Optional(t.String({ minLength: 3 })),
    currency: t.Optional(currency),
    attributeValueIds: t.Optional(t.Array(uuid)),
    stock: t.Optional(variantStock),
  },
  { additionalProperties: false },
);

export const variantOperations = t.Refine(
  t.Object(
    {
      create: t.Optional(t.Array(variantCreate, { minItems: 1 })),
      update: t.Optional(t.Array(variantUpdate, { minItems: 1 })),
      delete: t.Optional(t.Array(uuid, { minItems: 1 })),
    },
    { additionalProperties: false },
  ),
  onceEach,
  () => "A variant can only be updated or deleted once per request",
);
export type variantOperations = UnwrapSchema<typeof variantOperations>;

const productCreate = {
  translations: translationList(productTranslationCreate),
  status: productStatus,
  categoryId: uuid,
  images: t.Refine(
    t.Array(imageCreate, {
      minItems: 1,
      maxItems: MAX_IMAGES_PER_PRODUCT,
    }),
    (images) =>
      images
        .map(({ position }) => position)
        .toSorted((a, b) => a - b)
        .every((position, index) => position === index),
    () => "Image positions must be 0 to n-1, each used once",
  ),
  collectionIds: t.Optional(t.Array(uuid, { uniqueItems: true })),
};

export const postBody = t.Refine(
  t.Object(
    {
      ...productCreate,
      inventories: t.Optional(t.Array(inventoryCreate, { minItems: 1 })),
      variants: t.Array(variantCreate, { minItems: 1 }),
    },
    { additionalProperties: false },
  ),
  ({ inventories, variants }) => !stockRefsProblem(inventories, variants),
  ({ inventories, variants }) => stockRefsProblem(inventories, variants),
);
export type postBody = UnwrapSchema<typeof postBody>;
const patchRefsProblem = ({
  inventories,
  variants,
}: {
  inventories?: inventoryOperations;
  variants?: variantOperations;
}) =>
  stockRefsProblem(inventories?.create, [
    ...(variants?.create ?? []),
    ...(variants?.update ?? []),
  ]);
export const patchBody = t.Refine(
  t.Object(
    {
      translations: t.Optional(productTranslationEdits),
      status: t.Optional(productStatus),
      categoryId: t.Optional(uuid),
      inventories: t.Optional(inventoryOperations),
      images: t.Optional(imageOperations),
      variants: t.Optional(variantOperations),
      collectionIds: t.Optional(t.Array(uuid, { uniqueItems: true })),
    },
    { additionalProperties: false },
  ),
  (body) => !patchRefsProblem(body),
  patchRefsProblem,
);
export type patchBody = UnwrapSchema<typeof patchBody>;

const bulkProduct = t.Object(
  {
    id: uuid,
    version: t.Integer({ minimum: 1, maximum: 2_147_483_647 }),
    translations: t.Optional(productTranslationEdits),
    status: t.Optional(productStatus),
    collectionIds: t.Optional(t.Array(uuid, { uniqueItems: true })),
  },
  { additionalProperties: false, minProperties: 3 },
);

export const bulkPatchBody = t.Refine(
  t.Object(
    {
      products: t.Array(bulkProduct, {
        minItems: 1,
        maxItems: MAX_BULK_PRODUCTS,
        error: `Send 1 to ${MAX_BULK_PRODUCTS} products, each with its id, its version and at least one change.`,
      }),
    },
    { additionalProperties: false },
  ),
  ({ products }) => onceEach({ update: products }),
  () => "A product can only appear once per request",
);
export type bulkPatchBody = UnwrapSchema<typeof bulkPatchBody>;

export const bulkPatchResult = t.Object(
  {
    count: t.Integer(),
    products: t.Array(
      t.Object(
        { id: uuid, version: t.Integer() },
        { additionalProperties: false },
      ),
    ),
  },
  { additionalProperties: false },
);

export const bulkProblem = t.Object(
  {
    id: uuid,
    name: t.Optional(t.String()),
    code: t.String(),
    detail: t.String(),
    version: t.Optional(t.Integer()),
  },
  { additionalProperties: false },
);
export type bulkProblem = UnwrapSchema<typeof bulkProblem>;

const productColumns = {
  id: uuid,
  status: productStatus,
  stockState,
  stockDimension: t.Nullable(stockDimension),
  totalStock: t.Nullable(t.Integer({ minimum: 0 })),
  stockCount: t.Integer(),
  variantCount: t.Integer(),
  priceMin: t.Nullable(t.Integer()),
  priceMax: t.Nullable(t.Integer()),
  version: t.Integer(),
  categoryId: uuid,
  createdAt: t.Date(),
  updatedAt: t.Date(),
};

export const productListItem = t.Object(
  {
    ...productColumns,
    name: t.String(),
    slug: t.String(),
    description: t.String(),
    lowestStock: t.Nullable(
      t.Object(
        {
          available: stockAmount,
          lowStockAt: stockAmount,
          dimension: stockDimension,
        },
        { additionalProperties: false },
      ),
    ),
    img: t.Nullable(t.String()),
    imgMedium: t.Nullable(t.String()),
  },
  { additionalProperties: false },
);
export type productListItem = UnwrapSchema<typeof productListItem>;

type Text = typeof translated | ReturnType<typeof t.String>;

const variantValues = <T extends Text>(text: T) =>
  t.Array(
    t.Object(
      { id: uuid, value: text, attributeId: uuid },
      { additionalProperties: false },
    ),
  );

const categoryTree = <T extends Text>(text: T) =>
  t.Object(
    {
      id: uuid,
      name: text,
      attributes: t.Array(
        t.Object(
          {
            id: uuid,
            name: text,
            values: t.Array(
              t.Object(
                { id: uuid, value: text },
                { additionalProperties: false },
              ),
            ),
          },
          { additionalProperties: false },
        ),
      ),
    },
    { additionalProperties: false },
  );

const variantResult = t.Object(
  {
    id: uuid,
    sku: t.Nullable(t.String()),
    price: t.Integer(),
    currency,
    available: t.Nullable(stockAmount),
    stockState,
    stock: t.Nullable(
      t.Array(
        t.Object(
          { inventoryId: uuid, quantityPerUnit },
          { additionalProperties: false },
        ),
        { minItems: 1 },
      ),
    ),
    attributeValues: variantValues(translated),
  },
  { additionalProperties: false },
);

export const productResult = t.Object(
  {
    ...productColumns,
    translations: localized(
      t.Object(
        { name: t.String(), slug: t.String(), description: t.String() },
        { additionalProperties: false },
      ),
    ),
    category: categoryTree(translated),
    images: t.Array(imageResult),
    inventories: t.Array(stockResult),
    variants: t.Array(variantResult),
    collectionIds: t.Array(uuid),
  },
  { additionalProperties: false },
);
export type productResult = UnwrapSchema<typeof productResult>;

const STOCK_COUNTS = [
  "totalStock",
  "stockCount",
  "stockDimension",
  "version",
] as const;
export const publicListItem = t.Omit(
  productListItem,
  [...STOCK_COUNTS, "lowestStock"],
  { additionalProperties: false },
);
export type publicListItem = UnwrapSchema<typeof publicListItem>;
export const publicProductResult = t.Object(
  {
    ...t.Omit(productResult, [
      ...STOCK_COUNTS,
      "translations",
      "category",
      "inventories",
      "variants",
    ]).properties,
    name: t.String(),
    slug: t.String(),
    description: t.String(),
    category: categoryTree(t.String()),
    variants: t.Array(
      t.Object(
        {
          ...t.Omit(variantResult, ["available", "stock", "attributeValues"])
            .properties,
          attributeValues: variantValues(t.String()),
        },
        { additionalProperties: false },
      ),
    ),
  },
  { additionalProperties: false },
);
export type publicProductResult = UnwrapSchema<typeof publicProductResult>;

export function adminView<T extends object>(view: T) {
  if (!("totalStock" in view)) {
    throw new Error("This view has no stock counts: sign in as an admin.");
  }
  return view as Extract<T, { totalStock: number | null }>;
}

export const commentsResult = t.Object(
  {
    comments: t.Array(
      t.Object(
        {
          id: t.String(),
          text: t.String(),
          createdAt: t.Date(),
          user: t.Nullable(
            t.Object(
              { name: t.Nullable(t.String()) },
              { additionalProperties: false },
            ),
          ),
        },
        { additionalProperties: false },
      ),
    ),
    total: t.Integer(),
  },
  { additionalProperties: false },
);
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
