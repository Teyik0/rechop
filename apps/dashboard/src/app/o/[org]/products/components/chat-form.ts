import { attachedPhotos } from "@rechop/server/modules/mcp/model";
import * as ProductModel from "@rechop/server/modules/products/model";
import type { UnwrapSchema } from "elysia";
import { t } from "elysia";

import { priceEntries } from "../../../../../lib/prices";
import { m } from "../../../../../paraglide/messages";
import type { Product } from "./product-view";
import type { Stock, StockDraft } from "./stock";
import {
  initialShape,
  newRow,
  newStock,
  rowLabel,
  settle,
  shaped,
} from "./stock";

type Attribute = Product["category"]["attributes"][number];

const stockPlan = t.Refine(
  t.Object(
    {
      inventories: ProductModel.singlePostBody.properties.inventories,
      variants: t.Array(
        t.Pick(
          ProductModel.variantCreate,
          ["attributeValueIds", "prices", "stock"],
          { additionalProperties: false },
        ),
        { minItems: 1 },
      ),
    },
    {
      additionalProperties: false,
      description:
        "Every variant of the product and the stocks they draw from. Declare each stock once in inventories under a ref, then list in each variant's stock the refs it draws from with the amount taken per unit sold, in the stock's base unit. Its own stock per variant: one COUNT stock each, quantityPerUnit 1. One stock shared by every variant, e.g. a 5 kg sack sold as 50g and 100g pouches: one MASS stock of 5000000 mg, each variant taking its weight in mg. A variant may draw from several stocks, e.g. a gift box taking one jar of each spice. A stock that already exists, such as another product's, is not declared: link it by its inventoryId from list_inventories, and omit inventories when every stock already exists. A variant whose stock is null sells without counting stock",
    },
  ),
  ({ inventories, variants }) =>
    !ProductModel.stockRefsProblem(inventories, variants),
  ({ inventories, variants }) =>
    ProductModel.stockRefsProblem(inventories, variants),
);
type StockPlan = UnwrapSchema<typeof stockPlan>;

const productForm = t.Object(
  {
    ...t.Omit(ProductModel.singlePostBody, [
      "kind",
      "images",
      "inventories",
      "variants",
    ]).properties,
    stock: stockPlan,
    addPhotos: attachedPhotos,
  },
  { additionalProperties: false },
);
export type ProductForm = UnwrapSchema<typeof productForm>;

export const productFormTool = {
  name: "fill_product_form",
  starter: {
    label: m.chat_start_product,
    prompt: m.chat_start_product_prompt,
  },
  description:
    "Fill the product form open in the dashboard. It does not save: the user reviews and saves it, and the product, its variants and their stocks are created together. Take categoryId, collectionIds and attributeValueIds from list_categories and list_collections, and the inventoryId of an existing stock from list_inventories. The field stock holds the variants with their prices, not only their stock: send it as soon as the request gives a price, even for a single variant without attributes or whose stock is not counted. Price each variant in the stores that sell it, with storeId from list_stores and the amount in the smallest unit of that store's currency: stores that share their prices (sharesPricesWith) take one price, so give it for one of them. addPhotos: [\"photo:1\"] puts photos the user attached in this conversation after the images of the form, by their label, the first image being the cover: send it whenever a photo they attached shows this product, and only once. stock replaces every variant of the form; one with the same values keeps its images. The result shows what the form now holds: check each variant's values, prices and stock against the request, and call again only if one differs.",
  schema: productForm,
};

export const linkedIds = ({ variants }: StockPlan) => [
  ...new Set(
    variants.flatMap(({ stock }) =>
      (stock ?? []).flatMap((link) =>
        "inventoryId" in link ? [link.inventoryId] : [],
      ),
    ),
  ),
];

export const filledDraft = (
  { inventories = [], variants }: StockPlan,
  draft: StockDraft,
  linked: Stock[],
  attributes: Attribute[],
  productName: string,
) => {
  const planned = shaped(
    {
      stocks: [
        ...inventories.map(({ ref, lowStockAt = 0, ...stock }) =>
          newStock({ ...stock, key: ref, lowStockAt, named: true }),
        ),
        ...linked,
      ],
      variants: variants.map(({ attributeValueIds, prices, stock }) => ({
        ...newRow(),
        images:
          draft.variants.find(
            (row) =>
              !row.deleted &&
              row.attributeValueIds.toSorted().join() ===
                attributeValueIds.toSorted().join(),
          )?.images ?? [],
        attributeValueIds,
        prices: Object.fromEntries(
          prices.map(({ storeId, amount }) => [storeId, amount]),
        ),
        links: (stock ?? []).map((link) => ({
          stock: ProductModel.stockKey(link),
          quantityPerUnit: link.quantityPerUnit,
        })),
      })),
    },
    attributes,
  );
  return settle(
    {
      ...planned,
      varyBy: initialShape(attributes, planned.variants, true),
      stocks: [
        ...planned.stocks,
        ...draft.stocks.filter(
          ({ id }) => id && !linked.some((stock) => stock.id === id),
        ),
      ],
      variants: [
        ...draft.variants
          .filter(({ id }) => id)
          .map((row) => ({ ...row, deleted: true })),
        ...planned.variants,
      ],
    },
    attributes,
    productName,
  );
};

export const formRecap = (
  { layout, stocks, variants }: StockDraft,
  attributes: Attribute[],
) => {
  const active = variants.filter(({ deleted }) => !deleted);
  const used = new Set(
    active.flatMap(({ links }) => links.map(({ stock }) => stock)),
  );
  const names = new Map(stocks.map(({ key, name }) => [key, name]));
  return {
    layout,
    stocks: stocks
      .filter(({ key }) => used.has(key))
      .map(({ name, dimension, quantity }) => ({ name, dimension, quantity })),
    variants: active.map((row) => ({
      values: rowLabel(row, attributes),
      images: row.images.length,
      prices: priceEntries(row.prices),
      stock: row.links.map(({ stock, quantityPerUnit }) => ({
        name: names.get(stock),
        quantityPerUnit,
      })),
    })),
  };
};
