import type { languageCode } from "@spice-world/server/modules/locales/model";
import * as ProductModel from "@spice-world/server/modules/products/model";
import type { UnwrapSchema } from "elysia";
import { t } from "elysia";

import type { FoundComponents, OptionDraft, VariantDraft } from "./pack-draft";
import { apartValue, foundOption, newVariant, targetKey } from "./pack-draft";

const packForm = t.Object(
  t.Omit(ProductModel.bundlePostBody, ["kind", "images"]).properties,
  { additionalProperties: false },
);
export type PackForm = UnwrapSchema<typeof packForm>;
type Target = PackForm["variants"][number]["slots"][number]["options"][number];

export const packFormTool = {
  name: "fill_pack_form",
  description:
    "Fill the pack form open in the dashboard. It does not save: the user adds a cover image, reviews and saves it. Take each slot option's variantId, inventoryId or collectionId from search_pack_components, and collectionIds from list_collections. Prices are in euro cents: keep each variant's price below what its items cost bought apart. A slot with several options, or a collection, lets the customer choose. variants replaces every variant of the form. The result shows what the form now holds: check each variant's items and price against the request, and call again only if one differs.",
  schema: packForm,
};

const idOf = (target: Target) => {
  if ("variantId" in target) {
    return target.variantId;
  }
  return "inventoryId" in target ? target.inventoryId : target.collectionId;
};

const targetsOf = (variants: PackForm["variants"]) =>
  variants.flatMap(({ slots }) => slots.flatMap(({ options }) => options));

export const targetIds = (variants: PackForm["variants"]) => [
  ...new Set(targetsOf(variants).map(idOf)),
];

export const foundByTarget = (pages: FoundComponents[], locale: languageCode) =>
  new Map(
    pages
      .flatMap(({ variants, stocks, collections }) => [
        ...variants.map((found) =>
          foundOption({ kind: "variant", ...found }, locale),
        ),
        ...stocks.map((found) =>
          foundOption({ kind: "stock", ...found }, locale),
        ),
        ...collections.map((found) =>
          foundOption({ kind: "collection", ...found }, locale),
        ),
      ])
      .map((option) => [targetKey(option.target), option]),
  );

export const filledVariants = (
  variants: PackForm["variants"],
  found: Map<string, OptionDraft>,
): VariantDraft[] => {
  const missing = targetsOf(variants).filter(
    (target) => !found.has(targetKey(target)),
  );
  if (missing.length) {
    throw new Error(
      `Nothing matches ${missing.map((target) => JSON.stringify(target)).join(", ")}: take each id, and its kind, from search_pack_components.`,
    );
  }
  return variants.map(({ names, price, sku = "", slots }) => ({
    ...newVariant(
      Object.fromEntries(names.map(({ locale, name }) => [locale, name])),
    ),
    price,
    sku,
    slots: slots.map(({ quantity, options }) => ({
      key: crypto.randomUUID(),
      quantity,
      options: options.flatMap((target) => {
        const option = found.get(targetKey(target));
        return option
          ? [
              {
                ...option,
                key: crypto.randomUUID(),
                priceDelta: target.priceDelta ?? 0,
              },
            ]
          : [];
      }),
    })),
  }));
};

export const packRecap = (variants: VariantDraft[]) => ({
  variants: variants.map((variant) => ({
    names: variant.names,
    price: variant.price,
    boughtApart: apartValue(variant),
    slots: variant.slots.map(({ quantity, options }) => ({
      quantity,
      options: options.map(({ name, detail, priceDelta }) => ({
        name,
        detail,
        ...(priceDelta ? { priceDelta } : {}),
      })),
    })),
  })),
});
