import { tag } from "@spice-world/server/lib/cdn";

export const productPurge = (ids: string[], pagesMayMove: boolean) => {
  const pages = ids.map(tag.product);
  return pagesMayMove
    ? { stale: [tag.products], gone: pages }
    : { stale: [tag.products, ...pages] };
};
