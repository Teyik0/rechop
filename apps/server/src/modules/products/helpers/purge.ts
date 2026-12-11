import { tag } from "@spice-world/server/lib/cdn";

import type * as ProductModel from "../model";

export const productPurge = (
  organizationId: string,
  ids: string[],
  pagesMayMove: boolean,
  freed: string[] = [],
) => {
  const pages = ids.map(tag.product);
  const moved = freed.map(tag.product);
  return pagesMayMove
    ? { stale: [tag.products(organizationId)], gone: [...pages, ...moved] }
    : { stale: [tag.products(organizationId), ...pages], gone: moved };
};

export const renamed = (
  translations: ProductModel.productTranslationEdits | undefined,
  current: ProductModel.productResult["translations"] = {},
) =>
  Boolean(translations?.create?.length || translations?.delete?.length) ||
  (translations?.update ?? []).some(
    ({ locale, name }) => name !== undefined && name !== current[locale]?.name,
  );
