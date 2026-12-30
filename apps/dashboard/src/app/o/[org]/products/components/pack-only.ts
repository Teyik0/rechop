import type { languageCode } from "@rechop/server/modules/locales/model";

import { formatAlternatives } from "../../../../../lib/format";
import { m } from "../../../../../paraglide/messages";
import type { Product } from "./product-view";

type Holder = Product["variants"][number]["bundles"][number];

const packName = ({ translations }: Holder, locale: languageCode) =>
  translations[locale]?.name ??
  Object.values(translations)[0]?.name ??
  m.products_unnamed_pack();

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
  const [first] = drafts;
  if (!first) {
    return m.products_unsold({ name });
  }
  return drafts.length > 1
    ? m.products_unsold_drafts({ name, packs: formatAlternatives(drafts) })
    : m.products_unsold_draft({ name, pack: first });
};

export const packOnly = (product: Pick<Product, "variants">) =>
  product.variants.length > 0 &&
  product.variants.every(({ prices }) => !Object.keys(prices).length);
