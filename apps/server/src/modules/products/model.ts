import type { UnwrapSchema } from "elysia";

import { SKIP_MAX } from "../constants";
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
import {
  currency,
  priceEdits,
  priceMap,
  prices,
  surcharges,
} from "../price-lists/model";
import {
  catalogName,
  imageFile,
  imageLink,
  imageResult,
  inSequence,
  MAX_ATTRIBUTES,
  MAX_FILTER_VALUES,
  NAME_ERROR,
  nameRule,
  oneSource,
  oneSourceMessage,
  repeated,
  skip,
  t,
  take,
  uuid,
} from "../shared";
import { INLINE_PICKS, TAX_RATES } from "./constants";

export const MAX_IMAGES_PER_PRODUCT = 50;
export const MAX_BULK_PRODUCTS = 100;
export const MAX_OPERATIONS = 100;
export const MAX_BUNDLE_SLOTS = 20;
export const MAX_SLOT_QUANTITY = 100;
export const MAX_SLOT_OPTIONS = 20;
export const MAX_PICKABLE_VARIANTS = 100;
export const MAX_DESCRIPTION = 5000;

const productName = t.String({
  ...nameRule("(?!new['.-]*$)"),
  error: `${NAME_ERROR} A product cannot be named new.`,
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

export const taxRate = t.UnionEnum(TAX_RATES, {
  description:
    "The French VAT rate included in the price, in hundredths of a percent: 2000 = 20 % (alcohol always, most goods, sweets), 1000 = 10 % (food and drinks prepared to be eaten at once), 550 = 5.5 % (food and closed soft drinks that keep), 210 = 2.1 % (food in Corsica). A new product that names none takes the defaultTaxRate of its category. Unused while the merchant is VAT exempt.",
});
export type taxRate = UnwrapSchema<typeof taxRate>;

export const highestTaxRate = t.Nullable(taxRate, {
  description:
    "The highest VAT rate among its published single products, or null when it holds none: a pack with one rate for the whole must take the highest of its items.",
});

export const packTaxRate = t.Nullable(taxRate, {
  description:
    "One VAT rate for the whole pack, 2000 (20 %) by default: the highest rate of its contents, or lower only when what brings it is a mere accessory. null splits the price of the pack over its contents by their own prices, each at its own rate, as for a menu that holds wine.",
});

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
    "storeId",
    "assortment",
  ],
  { additionalProperties: false },
);
export type facetsQuery = UnwrapSchema<typeof facetsQuery>;

export const counted = t.ObjectClosed(
  {
    count: t.Integer({ minimum: 0, maximum: SKIP_MAX }),
    more: t.Boolean(),
  },
  {
    description: `Exact up to ${SKIP_MAX}. Counting stops there: more is true when there are more than count.`,
  },
);
export type counted = UnwrapSchema<typeof counted>;

export const facets = t.ObjectClosed({
  status: t.ObjectClosed({
    ALL: counted,
    PUBLISHED: counted,
    DRAFT: counted,
    ARCHIVED: counted,
  }),
  kind: t.ObjectClosed(
    { ALL: counted, SINGLE: counted, BUNDLE: counted },
    { description: "Products and packs matching every other filter." },
  ),
  stock: t.ObjectClosed({ low: counted, out: counted, untracked: counted }),
  category: t.Record(t.String(), counted),
  stats: t.ObjectClosed({
    all: counted,
    published: counted,
    draft: counted,
    low: counted,
    out: counted,
  }),
  preparing: t.Boolean({
    description:
      "true while the stock of the store in storeId is being recounted, after its locations or prices changed: low, out, the stock filter and the stock sort may be late for a few seconds. Badges and quantities are always exact.",
  }),
});
export type facets = UnwrapSchema<typeof facets>;

const imagePosition = t.Integer({
  minimum: 0,
  maximum: MAX_IMAGES_PER_PRODUCT - 1,
});

const imageRef = t.String({
  minLength: 1,
  maxLength: 64,
  description:
    "Key chosen by the client to link variants to an image sent in this same request. Never stored",
});

const newImage = { ref: t.Optional(imageRef), position: imagePosition };

const imageCreate = t.Union([
  t.ObjectClosed({ ...newImage, file: imageFile }),
  t.ObjectClosed({ ...newImage, url: imageLink }),
]);
export type imageCreate = UnwrapSchema<typeof imageCreate>;

export const imageOperations = t.CrudOperations(
  "Image",
  imageCreate,
  t.Refine(
    t.Edit({
      file: t.Optional(imageFile),
      url: t.Optional(imageLink),
      position: t.Optional(imagePosition),
    }),
    oneSource,
    oneSourceMessage,
  ),
  MAX_IMAGES_PER_PRODUCT,
);
export type imageOperations = UnwrapSchema<typeof imageOperations>;

const SEQUENCE = "Image positions must be 0 to n-1, each used once";

const createdImage = t.ObjectClosed({ ref: imageRef, position: imagePosition });
const linkedImage = t.ObjectClosed({ imageId: uuid, position: imagePosition });
export type linkedImage = UnwrapSchema<typeof linkedImage>;
const imageLinkCreate = t.Union([createdImage, linkedImage]);
export type variantImage = UnwrapSchema<typeof imageLinkCreate>;

const imageKeyOf = (image: variantImage) =>
  "ref" in image ? image.ref : image.imageId;

const variantImagesProblem = (images: variantImage[]) => {
  const twice = repeated(images.map(imageKeyOf));
  return twice
    ? `Image ${twice} is sent twice for one variant: send it once.`
    : (!inSequence(images) && SEQUENCE) || "";
};

const VARIANT_IMAGES = `The variant's own images, among those of the product, in display order: position 0 is its cover, positions are 0 to n-1. A variant without any shows the product's.`;

const newVariantImages = t.Optional(
  t.Refine(
    t.Array(createdImage, {
      maxItems: MAX_IMAGES_PER_PRODUCT,
      description: VARIANT_IMAGES,
    }),
    (images) => !variantImagesProblem(images),
    variantImagesProblem,
  ),
);
const variantImages = t.Optional(
  t.Refine(
    t.Array(imageLinkCreate, {
      maxItems: MAX_IMAGES_PER_PRODUCT,
      description: `${VARIANT_IMAGES} ref names an image created in this same request, imageId one the product already has.`,
    }),
    (images) => !variantImagesProblem(images),
    variantImagesProblem,
  ),
);

export interface VariantImageEdits {
  create?: variantImage[];
  delete?: string[];
  update?: linkedImage[];
}

const repeatedImage = (sent: object) => {
  const {
    create = [],
    update = [],
    delete: removed = [],
  } = sent as VariantImageEdits;
  const twice = repeated([
    ...create.map(imageKeyOf),
    ...update.map(({ imageId }) => imageId),
    ...removed,
  ]);
  return twice
    ? `Image ${twice} is sent more than once across create, update and delete: send it once.`
    : "";
};

const variantImageEdits = t.Operations(
  {
    create: t.OptionalArray(imageLinkCreate, MAX_IMAGES_PER_PRODUCT),
    update: t.OptionalArray(linkedImage, MAX_IMAGES_PER_PRODUCT),
    delete: t.OptionalArray(uuid, MAX_IMAGES_PER_PRODUCT),
  },
  repeatedImage,
  "Each image at most once across create, update and delete: create shows an image of the product on this variant (ref when this same request creates it, imageId otherwise), update moves one it shows, delete takes one off the variant and leaves it on the product. Position 0 is the variant's cover; the final positions are 0 to n-1.",
);

export const applyVariantImageEdits = (
  current: linkedImage[],
  { create = [], update = [], delete: removed = [] }: VariantImageEdits = {},
): variantImage[] => {
  const moved = new Map(
    update.map(({ imageId, position }) => [imageId, position]),
  );
  return [
    ...current
      .filter(({ imageId }) => !removed.includes(imageId))
      .map(({ imageId, position }) => ({
        imageId,
        position: moved.get(imageId) ?? position,
      })),
    ...create,
  ];
};

export const variantImagesChange = (
  current: linkedImage[],
  { create = [], update = [], delete: removed = [] }: VariantImageEdits = {},
) =>
  create.length > 0 ||
  removed.length > 0 ||
  update.some(({ imageId, position }) =>
    current.some(
      (image) => image.imageId === imageId && image.position !== position,
    ),
  );

interface ImageRefs {
  images?: { ref?: string }[];
  variants?: { images?: variantImage[] | VariantImageEdits }[];
}

const imageRefsProblem = ({ images = [], variants = [] }: ImageRefs) => {
  const refs = images.flatMap(({ ref }) => ref ?? []);
  const twice = repeated(refs);
  if (twice) {
    return `Image ref "${twice}" is declared twice`;
  }
  const unknown = variants
    .flatMap(({ images: sent = [] }) =>
      Array.isArray(sent) ? sent : (sent.create ?? []),
    )
    .find((image) => "ref" in image && !refs.includes(image.ref));
  return unknown
    ? `Image ref "${imageKeyOf(unknown)}" is used by a variant but not declared in images`
    : "";
};

const variantFields = {
  prices,
  sku: t.Optional(variantSku),
  attributeValueIds: t.Array(uuid, { maxItems: MAX_ATTRIBUTES }),
  stock: variantStock,
};

export const variantCreate = t.ObjectClosed({
  ...variantFields,
  images: variantImages,
});

const variantEdit = t.Edit({
  prices: t.Optional(priceEdits),
  sku: t.Optional(variantSku),
  attributeValueIds: t.Optional(t.Array(uuid, { maxItems: MAX_ATTRIBUTES })),
  stock: t.Optional(variantStock),
  images: t.Optional(variantImageEdits),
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

const optionSurcharges = { surcharges: t.Optional(surcharges) };

export const slotOption = t.Union([
  t.ObjectClosed({ variantId: uuid, ...optionSurcharges }),
  t.ObjectClosed({ inventoryId: uuid, ...optionSurcharges }),
  t.ObjectClosed(
    { collectionId: uuid, ...optionSurcharges },
    {
      description:
        "Any variant of the published single products of this collection, even one the store does not sell alone.",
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

const slotFields = { quantity: slotQuantity, options: slotOptions };

const slotWrite = t.ObjectClosed({ id: t.Optional(uuid), ...slotFields });
export type slotWrite = UnwrapSchema<typeof slotWrite>;

const slotIds = (slots: { id?: string }[]) =>
  slots.flatMap(({ id }) => id ?? []);

const bundleContents = t.Refine(
  t.Array(slotWrite, {
    minItems: 1,
    maxItems: MAX_BUNDLE_SLOTS,
    description:
      "The whole content of the pack variant, its slots in display order: a slot or an option left out is removed. Send back each slot to keep with its id from get_product, and a new one without id. An option is recognized by what it holds, and a new one shows after the ones already there.",
  }),
  (slots) => !repeated(slotIds(slots)),
  (slots) => `Slot ${repeated(slotIds(slots))} is sent twice: send it once.`,
);

const bundleVariantFields = {
  prices,
  sku: t.Optional(variantSku),
  names: textTranslations(catalogName),
  slots: t.Array(t.ObjectClosed(slotFields), {
    minItems: 1,
    maxItems: MAX_BUNDLE_SLOTS,
    description: "In display order.",
  }),
};

export const bundleVariantCreate = t.ObjectClosed({
  ...bundleVariantFields,
  images: variantImages,
});
export type bundleVariantCreate = UnwrapSchema<typeof bundleVariantCreate>;

const bundleVariantEdit = t.Edit({
  prices: t.Optional(priceEdits),
  sku: t.Optional(variantSku),
  names: t.Optional(textEdits(catalogName)),
  slots: t.Optional(bundleContents),
  images: t.Optional(variantImageEdits),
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
  "A single product's variants take attributeValueIds and stock; a pack's take names and slots.",
);
export type variantOperations = UnwrapSchema<typeof variantOperations>;

const perishable = t.Boolean({
  description:
    "true for what spoils quickly, such as a cooked dish or a fresh cheese: the law gives customers no right to withdraw from it, which the cart and the confirmation email then say. A pack has its own.",
});

const productCreate = {
  perishable: t.Optional(perishable),
  translations: translationList(productTranslationCreate),
  status: productStatus,
  images: t.Optional(
    t.Refine(
      t.Array(imageCreate, {
        maxItems: MAX_IMAGES_PER_PRODUCT,
        description:
          "Every image of the product, those of its variants included, each as file or url. Positions are 0 to n-1, each used once: 0 is the cover. A PUBLISHED product needs at least one; a draft may have none. The files of one request total at most 90 MB: send the others as url, or in a later update.",
        error: `Add up to ${MAX_IMAGES_PER_PRODUCT} images.`,
      }),
      inSequence,
      () => SEQUENCE,
    ),
  ),
  collectionIds: t.Optional(
    t.Array(uuid, { uniqueItems: true, maxItems: MAX_OPERATIONS }),
  ),
};

const newVariant = t.ObjectClosed({
  ...variantFields,
  images: newVariantImages,
});
const newBundleVariant = t.ObjectClosed({
  ...bundleVariantFields,
  images: newVariantImages,
});

const singlePostProblem = ({
  images,
  inventories,
  variants,
}: ImageRefs & {
  inventories?: { ref: string }[];
  variants: { images?: variantImage[]; stock?: stockLink[] | null }[];
}) =>
  stockRefsProblem(inventories, variants) ||
  imageRefsProblem({ images, variants });

export const singlePostBody = t.Refine(
  t.ObjectClosed(
    {
      kind: t.Optional(t.Literal("SINGLE")),
      ...productCreate,
      categoryId: uuid,
      taxRate: t.Optional(taxRate),
      locationId,
      inventories: t.Optional(
        t.Array(inventoryCreate, { minItems: 1, maxItems: MAX_OPERATIONS }),
      ),
      variants: t.Array(newVariant, {
        minItems: 1,
        maxItems: MAX_OPERATIONS,
        error: `Add 1 to ${MAX_OPERATIONS} variants.`,
      }),
    },
    {
      description:
        "Every stock ref in inventories is declared once and used by a variant; every ref a variant uses is declared; a variant links to each stock once. An image ref is declared once in images.",
    },
  ),
  (body) => !singlePostProblem(body),
  singlePostProblem,
);
export type singlePostBody = UnwrapSchema<typeof singlePostBody>;

export const bundlePostBody = t.Refine(
  t.ObjectClosed(
    {
      kind: t.Literal("BUNDLE"),
      ...productCreate,
      taxRate: t.Optional(packTaxRate),
      variants: t.Array(newBundleVariant, {
        minItems: 1,
        maxItems: MAX_OPERATIONS,
        error: `Add 1 to ${MAX_OPERATIONS} variants.`,
      }),
    },
    {
      description:
        "A pack has no category and no stock of its own: each variant lists its slots, and draws on the stock of what each slot holds.",
    },
  ),
  (body) => !imageRefsProblem(body),
  imageRefsProblem,
);
export type bundlePostBody = UnwrapSchema<typeof bundlePostBody>;

export const postBody = t.Union([singlePostBody, bundlePostBody]);
export type postBody = UnwrapSchema<typeof postBody>;
const patchRefsProblem = ({
  images,
  inventories,
  variants,
}: {
  images?: imageOperations;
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
  ]) ||
  imageRefsProblem({
    images: images?.create,
    variants: [...(variants?.create ?? []), ...(variants?.update ?? [])],
  });
export const patchBody = t.Refine(
  t.ObjectClosed(
    {
      translations: t.Optional(productTranslationEdits),
      status: t.Optional(productStatus),
      categoryId: t.Optional(uuid),
      taxRate: t.Optional(packTaxRate),
      perishable: t.Optional(perishable),
      locationId,
      inventories: t.Optional(inventoryOperations),
      images: t.Optional(imageOperations),
      variants: t.Optional(variantOperations),
      collections: t.Optional(t.References("Collection")),
    },
    {
      description:
        "Every stock ref in inventories is declared once and used by a variant; every ref a variant uses is declared; a variant links to each stock once. An image ref is declared once in images.create.",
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
        names: textEdits(catalogName),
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
    taxRate: t.Optional(packTaxRate),
    perishable: t.Optional(perishable),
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
  taxRate: packTaxRate,
  perishable,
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
      "in, low or out, from every location. With storeId, what that store can sell from the locations it sells from, over the variants it prices; null when it does not sell the product: not carried, or no price.",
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

const shownImages = t.ArrayUnbounded(linkedImage, {
  description:
    "The variant's own images, in display order, by their id in the product's images: the first is its cover. Empty when it shows the product's.",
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
  images: shownImages,
  bundles: t.ArrayUnbounded(holder, {
    description:
      "Packs holding this variant, in any status: those naming it in a slot, and those offering a collection of its product while the product is published. A variant without a price in a store is sold there only inside the packs listed here that it sells.",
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
  taxRate,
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
    t.String({
      description:
        "The cover thumbnail of the variant, or of the product when the variant has no image.",
    }),
  ),
  label: t.Nullable(text),
  sku: t.Nullable(t.String()),
});

const adminPick = t.ObjectClosed({
  ...pickFields(translated),
  taxRate,
  prices: priceMap,
  stockState,
});
const shopPick = t.ObjectClosed({
  ...pickFields(t.String()),
  price: listPrice,
  stockState,
});

const adminSurcharge = {
  surcharges: t.Record(t.String({ format: "uuid" }), t.Integer(), {
    description:
      "Added to the pack price for each item taken from this option, by store id; empty when it costs nothing more anywhere.",
  }),
};
const shopSurcharge = {
  surcharge: t.Integer({
    description:
      "Added to the pack price for each item taken from this option, in the store's currency.",
  }),
};

const adminComponent = t.ObjectClosed({
  id: uuid,
  ...adminPick.properties,
  ...adminSurcharge,
});
const shopComponent = t.ObjectClosed({
  id: uuid,
  ...shopPick.properties,
  ...shopSurcharge,
});

const stockOption = t.ObjectClosed({
  id: uuid,
  inventoryId: uuid,
  inventoryName: t.String(),
  ...adminSurcharge,
  stockState,
});

const publicStockOption = t.ObjectClosed(
  { id: uuid, name: t.String(), ...shopSurcharge, stockState },
  {
    description:
      "A stock such as a gift box, by the name the order lines show.",
  },
);

const collectionFields = <
  T extends Text,
  P extends typeof adminPick | typeof shopPick,
>(
  text: T,
  pick: P,
) => ({
  id: uuid,
  collectionId: uuid,
  collectionName: text,
  variants: t.Array(pick, {
    maxItems: INLINE_PICKS,
    description: `What the customer may pick: the variants of the published single products of the collection, those in stock first, then in collection order, the first ${INLINE_PICKS} only: page through all of them with GET /products/{id}/picks/{optionId} (list_option_picks).`,
  }),
});

const anyOfCollection = { description: "Any variant of a collection." };

const adminCollection = t.ObjectClosed(
  {
    ...collectionFields(translated, adminPick),
    ...adminSurcharge,
    highestTaxRate,
    cheapestPrice: t.Record(t.String({ format: "uuid" }), t.Integer(), {
      description:
        "The price of the cheapest variant the customer may pick, over the whole collection, by store id; a store missing here prices none of them.",
    }),
  },
  anyOfCollection,
);
const shopCollection = t.ObjectClosed(
  { ...collectionFields(t.String(), shopPick), ...shopSurcharge },
  anyOfCollection,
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
    t.ObjectClosed({ collectionId: uuid, name: translated, highestTaxRate }),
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
      options: t.ArrayUnbounded(options),
    }),
    { description: "In display order." },
  );

const fromPriceDescription =
  "The lowest price the customer can pay: price plus, for each slot, its cheapest surcharge times its quantity";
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
  images: shownImages,
  slots: bundleSlots(t.Union([adminComponent, stockOption, adminCollection])),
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
const ADMIN_ONLY = [...STOCK_COUNTS, "taxRate"] as const;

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
  ...t.Omit(productListItem, [...ADMIN_ONLY, "lowestStock", "carried"])
    .properties,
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
    ...ADMIN_ONLY,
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
        "bundles",
      ]).properties,
      ...shopVariantPrice,
      attributeValues: variantValues(t.String()),
    }),
    {
      description:
        "Variants this store sells on their own, at its prices. A variant without a price here is left out; empty when the product is sold only inside the packs in bundles.",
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
  ...t.Omit(bundleResult, [...ADMIN_ONLY, "translations", "variants"])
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
        t.Union([shopComponent, publicStockOption, shopCollection]),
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

export const subError = t.Object({
  code: t.Union([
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
