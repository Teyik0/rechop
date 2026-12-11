import { betterAuthPlugin } from "@spice-world/server/plugins/auth.plugin";
import { cdnPlugin } from "@spice-world/server/plugins/cdn.plugin";
import { drizzleErrorPlugin } from "@spice-world/server/plugins/drizzle.plugin";
import { validationErrorPlugin } from "@spice-world/server/plugins/validation.plugin";
import { furinInvalidate } from "@teyik0/furin";
import { Elysia } from "elysia";

import { imageCleanupPlugin } from "../../plugins/image.plugin";
import type { languageCode } from "../locales/model";
import { localeQuery } from "../locales/model";
import { localePlugin } from "../locales/plugin";
import { resolveProduct, resolveText } from "../locales/resolve";
import { mcpPlugin } from "../mcp/tools";
import { t, TAKE_MAX, uuid, uuidGuard, versionHeaders } from "../shared";
import { BundleOnlyFilterForbidden, StockSortForbidden } from "./errors";
import * as ProductModel from "./model";
import { productService } from "./service";

const visibility = (organizationId: string | null) =>
  organizationId ? {} : { status: "PUBLISHED" as const };

const publicItem = ({
  totalStock: _,
  stockCount: _count,
  stockDimension: _dimension,
  version: _version,
  lowestStock: _lowest,
  bundleOnlyCount: _bundleOnly,
  unsoldCount: _unsold,
  ...item
}: ProductModel.productListItem): ProductModel.publicListItem => item;

const publicSingle = (
  {
    totalStock: _,
    stockCount: _count,
    stockDimension: _dimension,
    version: _version,
    inventories: _inventories,
    ...product
  }: ProductModel.singleResult,
  locale: languageCode,
): ProductModel.publicProductResult => {
  const {
    translations: _translations,
    variants,
    ...resolved
  } = resolveProduct(product, locale);
  const packs = new Map(
    variants.flatMap(({ bundles }) =>
      bundles.flatMap(({ id, status, translations }) => {
        const text = translations[locale];
        return status === "PUBLISHED" && text
          ? [[id, { id, ...text }] as const]
          : [];
      }),
    ),
  );
  return {
    ...resolved,
    variants: variants.flatMap(
      ({
        available: _available,
        stock: _stock,
        bundleOnly,
        bundles: _bundles,
        ...variant
      }) => (bundleOnly ? [] : [variant]),
    ),
    bundles: [...packs.values()],
  };
};

const resolvePickable = <
  T extends {
    label: Parameters<typeof resolveText>[0] | null;
    productName: Parameters<typeof resolveText>[0];
    productSlug: Parameters<typeof resolveText>[0];
  },
>(
  pick: T,
  locale: languageCode,
) => ({
  ...pick,
  productName: resolveText(pick.productName, locale),
  productSlug: resolveText(pick.productSlug, locale),
  label: pick.label && resolveText(pick.label, locale),
});

const publicBundle = (
  {
    totalStock: _,
    stockCount: _count,
    stockDimension: _dimension,
    version: _version,
    translations,
    variants,
    ...product
  }: ProductModel.bundleResult,
  locale: languageCode,
): ProductModel.publicProductResult => ({
  ...product,
  ...(translations[locale] as NonNullable<(typeof translations)[languageCode]>),
  variants: variants.map(
    ({ available: _available, ready: _ready, names, slots, ...variant }) => ({
      ...variant,
      name: resolveText(names, locale),
      slots: slots.map(({ options, ...slot }) => ({
        ...slot,
        options: options.map((option) => {
          if ("variantId" in option) {
            return resolvePickable(option, locale);
          }
          if ("inventoryId" in option) {
            const { id, inventoryName, priceDelta, stockState } = option;
            return { id, name: inventoryName, priceDelta, stockState };
          }
          const { collectionName, variants: picks, ...collection } = option;
          return {
            ...collection,
            collectionName: resolveText(collectionName, locale),
            variants: picks.map((pick) => resolvePickable(pick, locale)),
          };
        }),
      })),
    }),
  ),
});

const publicProduct = (
  product: ProductModel.productResult,
  locale: languageCode,
) =>
  product.kind === "BUNDLE"
    ? publicBundle(product, locale)
    : publicSingle(product, locale);

export const productsRouter = new Elysia({
  normalize: false,
  name: "products",
  prefix: "/products",
  tags: ["Products"],
})
  .use(drizzleErrorPlugin)
  .use(validationErrorPlugin)
  .use(imageCleanupPlugin)
  .use(betterAuthPlugin)
  .use(cdnPlugin)
  .use(localePlugin)
  .use(furinInvalidate())
  .use(mcpPlugin)
  .get(
    "/",
    {
      access: "optional",
      liveLocale: true,
      cdn: "products",
      query: ProductModel.getQuery,
      response: {
        200: t.Array(
          t.Union([ProductModel.productListItem, ProductModel.publicListItem]),
          { maxItems: TAKE_MAX },
        ),
      },
      mcp: {
        name: "list_products",
        audience: ["admin", "shop"],
        description:
          'List products. Use for product search, ranking and stock questions; use get_product only with an id from it. Prices are in euro cents. untranslated: "<code>" keeps only products not yet translated into that language. Example: { locale: "fr", take: 5 }.',
      },
    },
    async ({ query, organizationId }) => {
      if (
        (query.sortBy === "stock" || query.sortBy === "level") &&
        !organizationId
      ) {
        return new StockSortForbidden();
      }
      if (query.bundleOnly && !organizationId) {
        return new BundleOnlyFilterForbidden();
      }
      const products = await productService.get({
        ...query,
        ...(organizationId ? {} : { status: "PUBLISHED", forSale: true }),
      });
      return products instanceof Error || organizationId
        ? products
        : products.map(publicItem);
    },
  )
  .get(
    "/count",
    {
      access: "optional",
      cdn: "products",
      query: ProductModel.countQuery,
      mcp: {
        name: "count_products",
        description: "Count products matching the filters.",
      },
    },
    async ({ query, organizationId }) =>
      await productService.count({
        ...query,
        ...(organizationId ? {} : { status: "PUBLISHED", forSale: true }),
      }),
  )
  .get(
    "/components",
    {
      member: true,
      query: ProductModel.componentsQuery,
      response: { 200: ProductModel.componentsResult },
      mcp: {
        name: "search_pack_components",
        description: `Search what can go in a pack slot, by name, SKU or attribute value: variants of draft or published single products (variantId, with price and available units), stocks such as gift boxes (inventoryId) and collections (collectionId), ${ProductModel.MAX_COMPONENT_HITS} of each at most: when more is true, raise skip by ${ProductModel.MAX_COMPONENT_HITS} to read the next ones. Pass the ids as slot options to update_product.`,
      },
    },
    async ({ query }) => await productService.components(query),
  )
  .get(
    "/facets",
    {
      member: true,
      liveLocale: true,
      query: ProductModel.facetsQuery,
      response: { 200: ProductModel.facets },
      mcp: {
        name: "product_facets",
        description:
          "Summarize product counts for the filters. Use for catalog aggregates, not to list products.",
      },
    },
    async ({ query }) => await productService.facets(query),
  )
  .post(
    "/",
    {
      member: true,
      body: ProductModel.postBody,
      response: {
        201: ProductModel.productResult,
      },
      imageCleanup: true,
    },
    async ({ body, invalidate }) => {
      invalidate("/products/facets");
      invalidate("/inventories");
      invalidate("/inventories/facets");
      invalidate("/inventories/:id");
      invalidate("/inventories/assembly/:variantId");
      invalidate("/inventories/:id/products");
      return await productService.post(body);
    },
  )
  .patch(
    "/bulk",
    {
      member: true,
      body: ProductModel.bulkPatchBody,
      response: {
        200: ProductModel.bulkPatchResult,
      },
      mcp: {
        name: "update_products",
        description:
          'Update up to 100 products in one atomic call: names and descriptions per language, status, collections. Each product needs its id and its version from list_products. collections takes { add: [id], remove: [id] } with ids from list_collections: a collection it is already in, or one to remove it is not in, changes nothing. translations takes create for a language the product lacks, update for one it has (only the fields to change; a new name keeps the old URL as a redirect) and delete for one to remove, each language once: { create: [{ locale, name, description }], update: [{ locale, name?, description? }], delete: [locale] }. To translate into a language that is not live yet, list the source texts with list_products { locale: <default>, untranslated: <new code>, take: 20 } and send them translated in batches of about 20, e.g. { products: [{ id, version, translations: { create: [{ locale: "en", name: "smoked paprika", description: "…" }] } }] }. If anything is wrong nothing is saved and details.products lists every product to fix with its problem; resend the whole batch once fixed.',
      },
    },
    async ({ body, invalidate }) => {
      invalidate("/products");
      invalidate("/products/facets");
      invalidate("/inventories");
      invalidate("/inventories/facets");
      invalidate("/inventories/:id");
      invalidate("/inventories/assembly/:variantId");
      invalidate("/inventories/:id/products");
      return await productService.bulkPatch(body);
    },
  )
  .get(
    "/slug/:slug",
    {
      access: "optional",
      liveLocale: true,
      params: t.Object({ slug: t.String({ minLength: 1 }) }),
      cdn: "product",
      query: localeQuery,
      response: {
        200: t.Union([
          ProductModel.productResult,
          ProductModel.publicProductResult,
        ]),
      },
      mcp: {
        name: "get_product_by_slug",
        audience: ["admin", "shop"],
        description:
          "Return one product by its URL slug. A slug of another language finds the same product, served in the requested locale.",
      },
    },
    async ({ params, query, organizationId }) => {
      const product = await productService.getBySlug({
        ...params,
        ...query,
        ...visibility(organizationId),
      });
      return product instanceof Error || organizationId
        ? product
        : publicProduct(product, query.locale);
    },
  )
  .guard({ schema: "merge", params: uuidGuard })
  .get(
    "/:id",
    {
      access: "optional",
      liveLocale: true,
      query: localeQuery,
      response: {
        200: t.Union([
          ProductModel.productResult,
          ProductModel.publicProductResult,
        ]),
      },
      mcp: {
        name: "get_product",
        audience: ["admin", "shop"],
        description: "Return one product by id. Use after list_products.",
      },
    },
    async ({ params, query, organizationId }) => {
      const product = await productService.getById({
        ...params,
        ...visibility(organizationId),
      });
      return product instanceof Error || organizationId
        ? product
        : publicProduct(product, query.locale);
    },
  )
  .get(
    "/:id/picks/:optionId",
    {
      access: "optional",
      liveLocale: true,
      params: t.Object({ optionId: uuid }),
      query: ProductModel.picksQuery,
      response: {
        200: t.Union([
          ProductModel.picksResult,
          ProductModel.publicPicksResult,
        ]),
      },
      mcp: {
        name: "list_option_picks",
        audience: ["admin", "shop"],
        description: `Page through every variant a customer may pick in a collection option of a pack, ${ProductModel.MAX_PICKABLE_VARIANTS} at most per page, in the order get_product lists them inline. Pass next back as cursor until it is null.`,
      },
    },
    async ({ params, query: { locale, ...page }, organizationId }) => {
      const picks = await productService.picks({
        ...params,
        ...page,
        ...visibility(organizationId),
      });
      return picks instanceof Error || organizationId
        ? picks
        : {
            ...picks,
            picks: picks.picks.map((pick) => resolvePickable(pick, locale)),
          };
    },
  )
  .get(
    "/:id/comments",
    {
      access: "optional",
      query: ProductModel.commentsQuery,
      response: {
        200: ProductModel.commentsResult,
      },
      mcp: {
        name: "list_product_comments",
        audience: ["admin", "shop"],
        description:
          "List customer comments on a product. Use an id from list_products.",
      },
    },
    async ({ params, query, organizationId }) =>
      await productService.getComments({
        ...params,
        ...query,
        ...visibility(organizationId),
      }),
  )
  .patch(
    "/:id",
    {
      member: true,
      body: ProductModel.patchBody,
      headers: versionHeaders,
      response: {
        200: ProductModel.productResult,
      },
      imageCleanup: true,
      mcp: {
        name: "update_product",
        description:
          "Update a product's fields, translations, variants, inventories and collections in one atomic call. Prices are in euro cents. translations: { create: [{ locale, name, description }] for a language the product lacks, update: [{ locale, name?, description? }] for one it has, delete: [locale] }, each language once; a new name keeps the old URL as a redirect. variants, inventories and images take { create, update: [{ id, ...changed fields }], delete: [id] }; inventories also takes release: [id]. A single product's variant takes bundleOnly: true to sell it only inside packs, hidden from the store. A pack variant takes slots as { create, update, delete } and slotIds, the whole ordered list of the slots it keeps, to reorder them; slots it creates go last. A slot's options take { create: [{ variantId } | { inventoryId } | { collectionId }, each with an optional priceDelta], update: [{ id, priceDelta }], delete: [id] }: several options, or a collection, let the customer choose; to change what an option holds, delete it and create another. collections takes { add: [id], remove: [id] } with ids from list_collections. Every list is optional and an empty one changes nothing; an id comes once across them. Pass x-version from get_product; a stale version is rejected with the current one. If ids or languages do not resolve nothing is saved and details.problems lists every one to fix.",
      },
    },
    async ({ params, body, headers, invalidate }) => {
      invalidate("/products");
      invalidate("/products/facets");
      invalidate("/inventories");
      invalidate("/inventories/facets");
      invalidate("/inventories/:id");
      invalidate("/inventories/assembly/:variantId");
      invalidate("/inventories/:id/products");
      return await productService.patch({
        ...params,
        ...body,
        expectedVersion: headers["x-version"],
      });
    },
  )
  .delete(
    "/:id",
    {
      member: true,
      imageCleanup: true,
      mcp: {
        name: "delete_product",
        description: "Delete a product by id. Irreversible.",
      },
    },
    async ({ params, invalidate }) => {
      invalidate("/products");
      invalidate("/products/facets");
      invalidate("/inventories");
      invalidate("/inventories/facets");
      invalidate("/inventories/:id");
      invalidate("/inventories/assembly/:variantId");
      invalidate("/inventories/:id/products");
      return await productService.delete(params);
    },
  );
