import type { UnwrapSchema } from "elysia";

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
import {
  imageResult,
  MAX_ATTRIBUTES,
  MAX_FILTER_VALUES,
  repeated,
  skip,
  t,
  take,
  uuid,
  WORD,
} from "../shared";

export const MAX_IMAGES_PER_PRODUCT = 10;
export const MAX_BULK_PRODUCTS = 100;
export const MAX_COMPONENT_QUANTITY = 1000;
const MAX_OPERATIONS = 100;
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

export const componentQuantity = t.Integer({
  minimum: 1,
  maximum: MAX_COMPONENT_QUANTITY,
  description: "Units of the component variant in one unit of the pack",
});
const componentLink = t.ObjectClosed({
  variantId: uuid,
  quantity: componentQuantity,
});
export type componentLink = UnwrapSchema<typeof componentLink>;
const variantComponents = t.Nullable(
  t.Refine(
    t.Array(componentLink, { minItems: 1, maxItems: MAX_OPERATIONS }),
    (components) =>
      new Set(components.map(({ variantId }) => variantId)).size ===
      components.length,
    () => "A variant holds the same component twice",
  ),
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
  categories: t.Optional(t.Array(uuid, { maxItems: MAX_FILTER_VALUES })),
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
});
export type getQuery = UnwrapSchema<typeof getQuery>;
export const commentsQuery = t.ObjectClosed({
  skip,
  take: take(15, 50),
});
export type commentsQuery = UnwrapSchema<typeof commentsQuery>;
export const countQuery = t.ObjectClosed({
  status: t.Optional(productStatus),
});
export type countQuery = UnwrapSchema<typeof countQuery>;
export const facetsQuery = t.Pick(
  getQuery,
  ["locale", "name", "categories", "status", "stock"],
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
  stock: t.ObjectClosed({ low: t.Integer(), out: t.Integer() }),
  category: t.Record(t.String(), t.Integer()),
  stats: t.ObjectClosed({
    all: t.Integer(),
    published: t.Integer(),
    draft: t.Integer(),
    low: t.Integer(),
    out: t.Integer(),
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
  price,
  sku: t.Optional(t.String({ minLength: 3 })),
  currency: t.Optional(currency),
  attributeValueIds: t.Array(uuid, { maxItems: MAX_ATTRIBUTES }),
  stock: variantStock,
  components: t.Optional(variantComponents),
});

export const variantOperations = t.CrudOperations(
  "Variant",
  variantCreate,
  t.Edit({
    price: t.Optional(price),
    sku: t.Optional(t.String({ minLength: 3 })),
    currency: t.Optional(currency),
    attributeValueIds: t.Optional(t.Array(uuid, { maxItems: MAX_ATTRIBUTES })),
    stock: t.Optional(variantStock),
    components: t.Optional(variantComponents),
  }),
  MAX_OPERATIONS,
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
      description: "Positions are 0 to n-1, each used once.",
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

export const postBody = t.Refine(
  t.ObjectClosed(
    {
      ...productCreate,
      inventories: t.Optional(
        t.Array(inventoryCreate, { minItems: 1, maxItems: MAX_OPERATIONS }),
      ),
      variants: t.Array(variantCreate, {
        minItems: 1,
        maxItems: MAX_OPERATIONS,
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
  t.ObjectClosed(
    {
      translations: t.Optional(productTranslationEdits),
      status: t.Optional(productStatus),
      categoryId: t.Optional(uuid),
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

const bulkProduct = t.ObjectClosed(
  {
    id: uuid,
    version: t.Integer({ minimum: 1, maximum: 2_147_483_647 }),
    translations: t.Optional(productTranslationEdits),
    status: t.Optional(productStatus),
    collections: t.Optional(t.References("Collection")),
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

export const productListItem = t.ObjectClosed({
  ...productColumns,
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

const variantComponentsOf = <T extends Text>(text: T) =>
  t.Nullable(
    t.Array(
      t.ObjectClosed({
        variantId: uuid,
        quantity: componentQuantity,
        productName: text,
        productSlug: t.Nullable(text),
        productCategoryId: uuid,
        sku: t.Nullable(t.String()),
        attributeValues: variantValues(text),
      }),
      { minItems: 1, maxItems: MAX_OPERATIONS },
    ),
  );

const variantResult = t.ObjectClosed({
  id: uuid,
  sku: t.Nullable(t.String()),
  price: t.Integer(),
  currency,
  available: t.Nullable(stockAmount),
  stockState,
  stock: t.Nullable(
    t.Array(t.ObjectClosed({ inventoryId: uuid, quantityPerUnit }), {
      minItems: 1,
      maxItems: MAX_OPERATIONS,
    }),
  ),
  components: variantComponentsOf(translated),
  attributeValues: variantValues(translated),
});

export const productResult = t.ObjectClosed({
  ...productColumns,
  translations: localized(
    t.ObjectClosed({
      name: t.String(),
      slug: t.String(),
      description: t.String(),
    }),
  ),
  category: categoryTree(translated),
  images: t.ArrayUnbounded(imageResult),
  inventories: t.ArrayUnbounded(stockResult),
  variants: t.ArrayUnbounded(variantResult),
  collectionIds: t.ArrayUnbounded(uuid),
});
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
export const publicProductResult = t.ObjectClosed({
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
  variants: t.ArrayUnbounded(
    t.ObjectClosed({
      ...t.Omit(variantResult, [
        "available",
        "stock",
        "components",
        "attributeValues",
      ]).properties,
      components: variantComponentsOf(t.String()),
      attributeValues: variantValues(t.String()),
    }),
  ),
});
export type publicProductResult = UnwrapSchema<typeof publicProductResult>;

export function adminView<T extends object>(view: T) {
  if (!("totalStock" in view)) {
    throw new Error("This view has no stock counts: sign in as an admin.");
  }
  return view as Extract<T, { totalStock: number | null }>;
}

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
