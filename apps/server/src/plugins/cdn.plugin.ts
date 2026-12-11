import { Elysia, ElysiaStatus } from "elysia";

import { BYPASS_HEADER, CACHE_CONTROL, tag } from "../lib/cdn";
import { LOCALE_CODE } from "../modules/locales/model";

type Tags = (
  value: Record<string, unknown>,
  params: Record<string, unknown>,
) => string[] | undefined;

type Slots = { options: { productId?: unknown; collectionId?: unknown }[] }[];

const MAX_TAGS = 128;

const optionTag = ({
  productId,
  collectionId,
}: Slots[number]["options"][number]) => {
  if (typeof productId === "string") {
    return [tag.product(productId)];
  }
  return typeof collectionId === "string" ? [tag.collection(collectionId)] : [];
};

const packTags = (id: string, variants: { slots?: Slots }[]) => {
  const tags = [
    tag.product(id),
    tag.categories,
    ...new Set(
      variants.flatMap(({ slots = [] }) =>
        slots.flatMap(({ options }) => options.flatMap(optionTag)),
      ),
    ),
  ];
  return tags;
};

/**
 * The tags of a response the CDN may share, or `undefined` when it must not be shared.
 * A shared response must be the same for every user: a product one only when it is
 * restricted to published products, since admins also see the others.
 */
const kinds = {
  products: () => [tag.products],
  product: (product) => {
    if (product.status !== "PUBLISHED" || typeof product.id !== "string") {
      return;
    }
    if (typeof product.categoryId === "string") {
      const collections = Array.isArray(product.collectionIds)
        ? product.collectionIds.flatMap((id) =>
            typeof id === "string" ? [tag.collection(id)] : [],
          )
        : [];
      return [
        tag.product(product.id),
        tag.category(product.categoryId),
        ...collections,
      ];
    }
    return product.kind === "BUNDLE" && Array.isArray(product.variants)
      ? packTags(product.id, product.variants)
      : undefined;
  },
  categories: () => [tag.categories],
  category: (category) =>
    typeof category.id === "string" ? [tag.category(category.id)] : undefined,
  storeLocales: (_, params) =>
    typeof params.storeId === "string"
      ? [tag.store(params.storeId)]
      : undefined,
  host: (store, params) =>
    typeof store.id === "string" && typeof params.host === "string"
      ? [tag.store(store.id), tag.host(params.host)]
      : undefined,
} satisfies Record<string, Tags>;

/** `cdn` lets the shared CDN keep a successful response, tagged for `purgeOnSuccess`. */
export const cdnPlugin = new Elysia({ normalize: false, name: "cdn" }).macro({
  cdn: (kind: keyof typeof kinds) => ({
    afterHandle({ params, query, request, responseValue, set }) {
      if (
        responseValue instanceof ElysiaStatus ||
        request.headers.has(BYPASS_HEADER) ||
        set.headers["cache-control"]
      ) {
        return;
      }
      const tags = kinds[kind](
        responseValue instanceof Object ? { ...responseValue } : {},
        params,
      );
      if (!tags) {
        return;
      }
      const { storeId } = params;
      const locale =
        typeof query.locale === "string" && LOCALE_CODE.test(query.locale)
          ? query.locale
          : undefined;
      if (locale) {
        tags.push(tag.locale(locale));
      }
      if (typeof storeId === "string" && locale) {
        tags.push(tag.storeLocale(storeId, locale));
      }
      if (tags.length > MAX_TAGS) {
        return;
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
