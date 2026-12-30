import type { languageCode } from "@rechop/server/modules/locales/model";
import { attachedPhotos } from "@rechop/server/modules/mcp/model";
import * as ProductModel from "@rechop/server/modules/products/model";
import type { UnwrapSchema } from "elysia";
import { t } from "elysia";

import { priceEntries } from "../../../../../lib/prices";
import { m } from "../../../../../paraglide/messages";
import type { FoundComponents, OptionDraft, VariantDraft } from "./pack-draft";
import {
  apartValue,
  foundOption,
  newVariant,
  targetId,
  targetKey,
} from "./pack-draft";

const packForm = t.Object(
  {
    ...t.Omit(ProductModel.bundlePostBody, ["kind", "images", "variants"])
      .properties,
    variants: t.Array(
      t.Omit(ProductModel.bundleVariantCreate, ["images"], {
        additionalProperties: false,
      }),
      { minItems: 1, maxItems: ProductModel.MAX_OPERATIONS },
    ),
    addPhotos: attachedPhotos,
  },
  { additionalProperties: false },
);
export type PackForm = UnwrapSchema<typeof packForm>;

export const packFormTool = {
  name: "fill_pack_form",
  starter: {
    label: m.chat_start_pack,
    prompt: m.chat_start_pack_prompt,
  },
  description:
    "Fill the pack form open in the dashboard. It does not save: the user reviews and saves it, and a published pack needs an image. addPhotos: [\"photo:1\"] puts photos the user attached in this conversation after the images of the form, by their label, the first image being the cover: send it whenever a photo they attached shows this pack, and only once; otherwise the user adds the images. Search each item once with search_pack_components and take its variantId, inventoryId or collectionId from the result: an item sold in the store is a product's variant, a stock is for packaging and items never sold apart. No other lookup is needed. collectionIds come from list_collections. Price each variant in the stores that sell it, with storeId from list_stores and the amount in the smallest unit of that store's currency: stores that share their prices (sharesPricesWith) take one price, so give it for one of them. Keep each price below what its items cost bought apart in that store. A slot with several options, or a collection, lets the customer choose; an option that costs more takes surcharges, one per store that prices the variant (0 where it is included), and the others none. variants replaces every variant of the form; one with the same name keeps its images. The result shows what the form now holds: check each variant's items and prices against the request, and call again only if one differs.",
  schema: packForm,
};

const targetsOf = (variants: PackForm["variants"]) =>
  variants.flatMap(({ slots }) => slots.flatMap(({ options }) => options));

const targetIds = (variants: PackForm["variants"]) => [
  ...new Set(targetsOf(variants).map(targetId)),
];

const foundByTarget = (pages: FoundComponents[], locale: languageCode) =>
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

const amountsOf = (entries: PackForm["variants"][number]["prices"] = []) =>
  Object.fromEntries(entries.map(({ storeId, amount }) => [storeId, amount]));

const sameName =
  (draft: VariantDraft) =>
  ({ names }: PackForm["variants"][number]) =>
    names.some(({ locale, name }) => draft.names[locale]?.trim() === name);

const imagesFor = (
  variants: PackForm["variants"],
  index: number,
  current: VariantDraft[],
) => {
  const variant = variants[index] as PackForm["variants"][number];
  const named = current.find((draft) => sameName(draft)(variant));
  const inPlace = current[index];
  const renamed =
    inPlace && !variants.some(sameName(inPlace)) ? inPlace : undefined;
  return (named ?? renamed)?.images ?? [];
};

const filledVariants = (
  variants: PackForm["variants"],
  found: Map<string, OptionDraft>,
  current: VariantDraft[],
): VariantDraft[] => {
  const missing = targetsOf(variants).filter(
    (target) => !found.has(targetKey(target)),
  );
  if (missing.length) {
    throw new Error(
      `Nothing matches ${missing.map((target) => JSON.stringify(target)).join(", ")}: take each id, and its kind, from search_pack_components.`,
    );
  }
  return variants.map((variant, index) => ({
    ...newVariant(
      Object.fromEntries(
        variant.names.map(({ locale, name }) => [locale, name]),
      ),
    ),
    images: imagesFor(variants, index, current),
    prices: amountsOf(variant.prices),
    sku: variant.sku ?? "",
    slots: variant.slots.map(({ quantity, options }) => ({
      key: crypto.randomUUID(),
      quantity,
      options: options.flatMap((target) => {
        const option = found.get(targetKey(target));
        return option
          ? [
              {
                ...option,
                key: crypto.randomUUID(),
                surcharges: amountsOf(target.surcharges),
              },
            ]
          : [];
      }),
    })),
  }));
};

export const filledFrom = async (
  variants: PackForm["variants"],
  read: (ids: string[]) => Promise<FoundComponents>,
  locale: languageCode,
  current: VariantDraft[],
) => {
  const ids = targetIds(variants);
  const pages = await Promise.all(
    Array.from(
      { length: Math.ceil(ids.length / ProductModel.MAX_COMPONENT_HITS) },
      (_, page) =>
        read(
          ids.slice(
            page * ProductModel.MAX_COMPONENT_HITS,
            (page + 1) * ProductModel.MAX_COMPONENT_HITS,
          ),
        ),
    ),
  );
  return filledVariants(variants, foundByTarget(pages, locale), current);
};

export const packRecap = (variants: VariantDraft[]) => ({
  variants: variants.map((variant) => ({
    names: variant.names,
    images: variant.images.length,
    prices: priceEntries(variant.prices),
    boughtApart: Object.fromEntries(
      Object.keys(variant.prices).map((storeId) => [
        storeId,
        apartValue(variant, storeId),
      ]),
    ),
    slots: variant.slots.map(({ quantity, options }) => ({
      quantity,
      options: options.map(({ name, detail, kind, surcharges }) => ({
        name,
        kind,
        detail,
        surcharges: priceEntries(surcharges),
      })),
    })),
  })),
});
