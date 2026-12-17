import type { languageCode } from "@rechop/server/modules/locales/model";

import { formatList } from "../../../../lib/format";
import type { Product } from "./product-view";

type Holder = Product["variants"][number]["bundles"][number];

const packName = ({ translations }: Holder, locale: languageCode) =>
  translations[locale]?.name ??
  Object.values(translations)[0]?.name ??
  "unnamed pack";

export const soldInPack = (bundles: Holder[]) =>
  bundles.some(({ status }) => status === "PUBLISHED");

export const unsoldText = (
  name: string,
  bundles: Holder[],
  locale: languageCode,
) => {
  const drafts = bundles.flatMap((pack) =>
    pack.status === "DRAFT" ? [packName(pack, locale)] : [],
  );
  return `${name} has no price in a store and no published pack holds it: nobody can buy it.${
    drafts.length
      ? ` Publish ${drafts.length > 1 ? "one of the draft packs" : "the draft pack"} ${formatList(drafts)}, or give it a price.`
      : " Put it in a published pack, or give it a price."
  }`;
};

export const packOnly = (product: Pick<Product, "variants">) =>
  product.variants.length > 0 &&
  product.variants.every(({ prices }) => !Object.keys(prices).length);
