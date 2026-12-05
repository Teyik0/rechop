import { tag } from "@spice-world/server/lib/cdn";

import type * as ProductModel from "../model";

export const productPurge = (ids: string[], pagesMayMove: boolean) => {
  const pages = ids.map(tag.product);
  return pagesMayMove
    ? { stale: [tag.products], gone: pages }
    : { stale: [tag.products, ...pages] };
};

export const renamed = (
  translations: ProductModel.patchBody["translations"] = {},
) =>
  Object.values(translations).some(
    (text) => text === null || text.name !== undefined,
  );
