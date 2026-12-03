import type { UnwrapSchema } from "elysia";
import { t } from "elysia";

import * as ProductModel from "../products/model";

export const chart = t.Object(
  {
    title: t.String({ minLength: 1 }),
    kind: t.Union([t.Literal("trend"), t.Literal("ranking")], {
      description:
        "trend: one value per consecutive date, oldest first. ranking: named items, in the order to show",
    }),
    unit: t.Union([t.Literal("cents"), t.Literal("count")], {
      description: "cents for money exactly as the API returns it",
    }),
    series: t.Array(
      t.Object(
        {
          name: t.String({ minLength: 1 }),
          points: t.Array(
            t.Object(
              {
                label: t.String({
                  minLength: 1,
                  description: "Unique within its series",
                }),
                value: t.Number({ minimum: 0 }),
              },
              { additionalProperties: false },
            ),
            { minItems: 2, maxItems: 90 },
          ),
        },
        { additionalProperties: false },
      ),
      {
        minItems: 1,
        maxItems: 4,
        description:
          "One series per compared measure of the same unit (e.g. this week and last week); points of different series line up by label",
      },
    ),
  },
  { additionalProperties: false },
);
export type chart = UnwrapSchema<typeof chart>;

export const productFormTool = {
  name: "fill_product_form",
  description:
    "Fill the product form open in the dashboard. It does not save: the user reviews and saves it, and the product, its variants and their stocks are created together. Take categoryId, collectionIds and attributeValueIds from list_categories and list_collections, and the inventoryId of an existing stock from list_inventories. stock replaces every variant of the form. The result shows what the form now holds: check each variant's values, price and stock against the request, and call again only if one differs.",
  schema: ProductModel.productForm,
};
