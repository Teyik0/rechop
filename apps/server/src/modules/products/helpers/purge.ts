import { tag } from "@spice-world/server/lib/cdn";

import { localeEntries } from "../../locales/model";
import type * as ProductModel from "../model";

export const productPurge = (
  ids: string[],
  pagesMayMove: boolean,
  freed: string[] = [],
) => {
  const pages = ids.map(tag.product);
  const moved = freed.map(tag.product);
  return pagesMayMove
    ? { stale: [tag.products], gone: [...pages, ...moved] }
    : { stale: [tag.products, ...pages], gone: moved };
};

export const renamed = (
  translations: ProductModel.patchBody["translations"] = {},
  current: ProductModel.productResult["translations"] = {},
) =>
  localeEntries(translations).some(
    ([locale, text]) =>
      text === null ||
      (text.name !== undefined && text.name !== current[locale]?.name),
  );
