import { betterAuthPlugin } from "@rechop/server/plugins/auth.plugin";
import { drizzleErrorPlugin } from "@rechop/server/plugins/drizzle.plugin";
import { validationErrorPlugin } from "@rechop/server/plugins/validation.plugin";
import { furinInvalidate } from "@teyik0/furin";
import { Elysia } from "elysia";

import { imageCleanupPlugin } from "../../plugins/image.plugin";
import { TAKE_MAX } from "../constants";
import { readFormNull } from "../form-body";
import { localeQuery } from "../locales/model";
import { mcpPlugin } from "../mcp/tools";
import { t, uuid, uuidGuard, versionHeaders } from "../shared";
import * as ProductModel from "./model";
import { productService } from "./service";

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
  .use(furinInvalidate())
  .use(mcpPlugin)
  .get(
    "/",
    {
      member: "catalog",
      query: ProductModel.getQuery,
      response: {
        200: t.Array(ProductModel.productListItem, { maxItems: TAKE_MAX }),
      },
      mcp: {
        name: "list_products",
        description:
          'List products. Use for product search, ranking and stock questions; use get_product only with an id from it. Prices are per store: send storeId for the price range each product sells at in that store, to sort by priceMin or priceMax, and to read carried, whether the assortment of that store holds the product (assortment: "in" or "out" keeps one side; update_store changes it). Stock follows storeId too: with it, stockState, totalStock, lowestStock, the stock filter and the stock sort count only the locations that store sells from, and stockState is null when the store does not sell the product; without it they count every location. untranslated: "<code>" keeps only products not yet translated into that language. Example: { locale: "fr", take: 5 }.',
      },
    },
    async ({ query, organizationId }) =>
      await productService.get({ ...query, organizationId }),
  )
  .get(
    "/count",
    {
      member: "catalog",
      query: ProductModel.countQuery,
      mcp: {
        name: "count_products",
        description: "Count products matching the filters.",
      },
    },
    async ({ query, organizationId }) =>
      await productService.count({ ...query, organizationId }),
  )
  .get(
    "/components",
    {
      member: "catalog",
      query: ProductModel.componentsQuery,
      response: { 200: ProductModel.componentsResult },
      mcp: {
        name: "search_pack_components",
        description: `Search what can go in a pack slot, by name, SKU or attribute value: variants of draft or published single products (variantId, with prices by store and available units), stocks such as gift boxes (inventoryId) and collections (collectionId), ${ProductModel.MAX_COMPONENT_HITS} of each at most: when more is true, raise skip by ${ProductModel.MAX_COMPONENT_HITS} to read the next ones. Pass the ids as slot options to update_product.`,
      },
    },
    async ({ query, organizationId }) =>
      await productService.components({ ...query, organizationId }),
  )
  .get(
    "/facets",
    {
      member: "catalog",
      query: ProductModel.facetsQuery,
      response: { 200: ProductModel.facets },
      mcp: {
        name: "product_facets",
        description:
          "Summarize product counts for the filters. Use for catalog aggregates, not to list products. Each counter is exact up to 10,000: when more is true there are more than count, so say more than 10,000. With storeId, low and out count the products that store sells and is short of at the locations it sells from; without it, every location.",
      },
    },
    async ({ query, organizationId }) =>
      await productService.facets({ ...query, organizationId }),
  )
  .post(
    "/",
    {
      member: "catalog",
      body: ProductModel.postBody,
      transform: readFormNull("taxRate"),
      response: {
        201: ProductModel.productResult,
      },
      imageCleanup: true,
      mcp: {
        name: "create_product",
        description:
          'Create a product or a pack with its translations, images, variants, prices and stocks, in one atomic call: if anything is refused, nothing is created. images: [{ url, position, ref? }], each a public https address the server downloads, position 0 being the cover; a draft may have none, a PUBLISHED product needs one. A variant shows its own images with images: [{ ref, position }], each ref naming one of images; without any it shows those of the product. If you cannot get a public address for a photo, create the draft without it and ask the user to add it from the dashboard. A single product takes categoryId, from list_categories, and variants with attributeValueIds from get_category: one variant alone needs none, several each need their own values. prices: [{ storeId, amount }], in the smallest unit of the currency of the store, ids from list_stores. stock: null sells without counting; otherwise declare inventories: [{ ref, name, dimension, quantity }] and link them with stock: [{ ref, quantityPerUnit }], or link one that exists with inventoryId. A pack has kind: "BUNDLE", no categoryId, and variants with names and slots: [{ quantity, options: [{ variantId } | { inventoryId } | { collectionId }] }], from search_pack_components. taxRate is its French VAT rate, included in the prices; when left out, a product takes the defaultTaxRate of its category and a pack 2000 (20 %); for a pack, null splits its price over its contents, each at its own rate. Names are lowercase, with digits, hyphens, dots and straight apostrophes; the URL follows the name, so two names that differ only by those marks are refused. Example: { status: "DRAFT", categoryId, translations: [{ locale: "fr", name: "poivre noir", description: "Un poivre rond." }], images: [{ url: "https://example.com/pot.jpg", position: 0, ref: "pot" }], variants: [{ attributeValueIds: [], prices: [{ storeId, amount: 590 }], stock: null, images: [{ ref: "pot", position: 0 }] }] }.',
      },
    },
    async ({ body, invalidate, organizationId }) => {
      invalidate("/products/facets");
      invalidate("/inventories");
      invalidate("/inventories/facets");
      invalidate("/locations");
      invalidate("/inventories/:id");
      invalidate("/inventories/assembly/:variantId");
      invalidate("/inventories/:id/products");
      invalidate("/inventories/:id/levels");
      return await productService.post({ ...body, organizationId });
    },
  )
  .patch(
    "/bulk",
    {
      member: "catalog",
      body: ProductModel.bulkPatchBody,
      response: {
        200: ProductModel.bulkPatchResult,
      },
      mcp: {
        name: "update_products",
        description:
          'Update up to 100 products in one atomic call: names and descriptions per language, status, collections, VAT rate (taxRate, in hundredths of a percent: 550 = 5.5 %). Each product needs its id and its version from list_products. collections takes { add: [id], remove: [id] } with ids from list_collections: a collection it is already in, or one to remove it is not in, changes nothing. translations takes create for a language the product lacks, update for one it has (only the fields to change; a new name keeps the old URL as a redirect) and delete for one to remove, each language once: { create: [{ locale, name, description }], update: [{ locale, name?, description? }], delete: [locale] }. To translate into a language that is not live yet, list the source texts with list_products { locale: <default>, untranslated: <new code>, take: 20 } and send them translated in batches of about 20, e.g. { products: [{ id, version, translations: { create: [{ locale: "en", name: "smoked paprika", description: "…" }] } }] }. If anything is wrong nothing is saved and details.products lists every product to fix with its problem; resend the whole batch once fixed.',
      },
    },
    async ({ body, invalidate, organizationId }) => {
      invalidate("/products");
      invalidate("/stores/:storeId/products");
      invalidate("/products/facets");
      invalidate("/inventories");
      invalidate("/inventories/facets");
      invalidate("/locations");
      invalidate("/inventories/:id");
      invalidate("/inventories/assembly/:variantId");
      invalidate("/inventories/:id/products");
      invalidate("/inventories/:id/levels");
      return await productService.bulkPatch({ ...body, organizationId });
    },
  )
  .get(
    "/slug/:slug",
    {
      member: "catalog",
      params: t.Object({ slug: t.String({ minLength: 1 }) }),
      query: localeQuery,
      response: { 200: ProductModel.productResult },
      mcp: {
        name: "get_product_by_slug",
        description:
          "Return one product by its URL slug. A slug of another language finds the same product, served in the requested locale.",
      },
    },
    async ({ params, query, organizationId }) =>
      await productService.getBySlug({ ...params, ...query, organizationId }),
  )
  .guard({ schema: "merge", params: uuidGuard })
  .get(
    "/:id",
    {
      member: "catalog",
      query: localeQuery,
      response: { 200: ProductModel.productResult },
      mcp: {
        name: "get_product",
        description: "Return one product by id. Use after list_products.",
      },
    },
    async ({ params, query, organizationId }) =>
      await productService.getById({ ...params, ...query, organizationId }),
  )
  .get(
    "/:id/picks/:optionId",
    {
      member: "catalog",
      params: t.Object({ optionId: uuid }),
      query: ProductModel.picksQuery,
      response: { 200: ProductModel.picksResult },
      mcp: {
        name: "list_option_picks",
        description: `Page through every variant a customer may pick in a collection option of a pack, ${ProductModel.MAX_PICKABLE_VARIANTS} at most per page, in the order get_product lists them inline. Pass next back as cursor until it is null.`,
      },
    },
    async ({ params, query, organizationId }) =>
      await productService.picks({ ...params, ...query, organizationId }),
  )
  .patch(
    "/:id",
    {
      member: "catalog",
      body: ProductModel.patchBody,
      transform: readFormNull("taxRate"),
      headers: versionHeaders,
      response: {
        200: ProductModel.productResult,
      },
      imageCleanup: true,
      mcp: {
        name: "update_product",
        description:
          "Update a product's fields (its VAT rate, taxRate, included), translations, variants, inventories and collections in one atomic call. A variant's prices take { create: [{ storeId, amount }], update: [{ storeId, amount }], delete: [storeId] }, amounts in the smallest unit of the store's currency (cents), store ids from list_stores; a store sells only the variants it prices, and stores that share their prices (sharesPricesWith) change together. translations: { create: [{ locale, name, description }] for a language the product lacks, update: [{ locale, name?, description? }] for one it has, delete: [locale] }, each language once; a new name keeps the old URL as a redirect. variants, inventories and images take { create, update: [{ id, ...changed fields }], delete: [id] }; inventories also takes release: [id]. A new image is { url, position, ref? }: the server downloads the public https address, and position 0 is the cover; images.update can replace one (url) or move it (position), and the final positions must be 0 to n-1. images of a variant takes { create: [{ ref } or { imageId }, with position], update: [{ imageId, position }], delete: [imageId] }: it shows images of the product on that variant, so a photo of one variant is added to images with a ref, then linked by that ref in the same call. An image a variant shows leaves the product only if the same call takes it off that variant. A published product keeps at least one image. A single product's variant without a price in a store is sold there only inside packs. A pack variant's slots are sent whole, in display order: [{ id of a slot it keeps, quantity, options: [{ variantId } | { inventoryId } | { collectionId }] }], as get_product returns them; a slot left out is removed, one without id is added. Several options, or a collection, let the customer choose; each then takes surcharges: [{ storeId, amount }], added to the pack's price in that store: one amount for every store that sells the pack (0 where it is included), or none at all when the option costs nothing more. collections takes { add: [id], remove: [id] } with ids from list_collections. Every list is optional and an empty one changes nothing; an id comes once across them. Pass x-version from get_product; a stale version is rejected with the current one. If ids or languages do not resolve nothing is saved and details.problems lists every one to fix. Publishing a product and pricing it in a store does the PRODUCT and PRICE steps of get_launch_status.",
      },
    },
    async ({ params, body, headers, invalidate, organizationId }) => {
      invalidate("/products");
      invalidate("/stores/:storeId/products");
      invalidate("/products/facets");
      invalidate("/inventories");
      invalidate("/inventories/facets");
      invalidate("/locations");
      invalidate("/inventories/:id");
      invalidate("/inventories/assembly/:variantId");
      invalidate("/inventories/:id/products");
      invalidate("/inventories/:id/levels");
      return await productService.patch({
        ...params,
        ...body,
        expectedVersion: headers["x-version"],
        organizationId,
      });
    },
  )
  .delete(
    "/:id",
    {
      member: "catalog",
      imageCleanup: true,
      mcp: {
        name: "delete_product",
        description: "Delete a product by id. Irreversible.",
      },
    },
    async ({ params, invalidate, organizationId }) => {
      invalidate("/products");
      invalidate("/stores/:storeId/products");
      invalidate("/products/facets");
      invalidate("/inventories");
      invalidate("/inventories/facets");
      invalidate("/locations");
      invalidate("/inventories/:id");
      invalidate("/inventories/assembly/:variantId");
      invalidate("/inventories/:id/products");
      invalidate("/inventories/:id/levels");
      return await productService.delete({ ...params, organizationId });
    },
  );
