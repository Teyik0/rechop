import { Elysia, ElysiaStatus } from "elysia";

import { BYPASS_HEADER, CACHE_CONTROL, tag } from "../lib/cdn";
import { LOCALE_CODE } from "../modules/locales/model";

type Tags = (
  query: Record<string, unknown>,
  value: Record<string, unknown>,
) => string[] | undefined;

const strings = (items: unknown[]) =>
  items.filter((item): item is string => typeof item === "string");

const listOf = (value: unknown) => (Array.isArray(value) ? value : []);

const itemsOf = (variants: unknown) =>
  listOf(variants).flatMap((variant) => listOf(variant?.items));

const unique = (tags: string[]) => [...new Set(tags)];

/**
 * The tags of a response the CDN may share, or `undefined` when it must not be shared.
 * A shared response must be the same for every user: a product one only when it is
 * restricted to published products, since admins also see the others.
 */
const kinds = {
  products: (query) =>
    query.status === "PUBLISHED" ? [tag.products] : undefined,
  product: (_, product) =>
    product.status === "PUBLISHED" &&
    typeof product.id === "string" &&
    typeof product.categoryId === "string"
      ? unique([
          tag.product(product.id),
          tag.category(product.categoryId),
          ...strings(
            itemsOf(product.variants).map((item) => item?.productId),
          ).map(tag.product),
          ...strings(
            itemsOf(product.variants).map((item) => item?.productCategoryId),
          ).map(tag.category),
        ])
      : undefined,
  categories: () => [tag.categories],
  category: (_, category) =>
    typeof category.id === "string" ? [tag.category(category.id)] : undefined,
  locales: () => [tag.locales],
} satisfies Record<string, Tags>;

/** `cdn` lets the shared CDN keep a successful response, tagged for `purgeOnSuccess`. */
export const cdnPlugin = new Elysia({ normalize: false, name: "cdn" }).macro({
  cdn: (kind: keyof typeof kinds) => ({
    afterHandle({ query, request, responseValue, set }) {
      if (
        responseValue instanceof ElysiaStatus ||
        request.headers.has(BYPASS_HEADER) ||
        set.headers["cache-control"]
      ) {
        return;
      }
      const tags = kinds[kind](
        query,
        responseValue instanceof Object ? { ...responseValue } : {},
      );
      if (!tags) {
        return;
      }
      if (typeof query.locale === "string" && LOCALE_CODE.test(query.locale)) {
        tags.push(tag.locale(query.locale));
      }
      set.headers["cache-control"] = CACHE_CONTROL;
      set.headers["vercel-cache-tag"] = tags.join(",");
      // keep the vary set by CORS: the cached body carries its allowed origin
      set.headers.vary = [set.headers.vary, BYPASS_HEADER]
        .filter(Boolean)
        .join(", ");
    },
  }),
});
