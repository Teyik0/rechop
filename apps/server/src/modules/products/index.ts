import type { User } from "@spice-world/server/plugins/auth.plugin";
import {
  betterAuthPlugin,
  isAdmin,
} from "@spice-world/server/plugins/auth.plugin";
import { cdnPlugin } from "@spice-world/server/plugins/cdn.plugin";
import { drizzleErrorPlugin } from "@spice-world/server/plugins/drizzle.plugin";
import { furinInvalidate } from "@teyik0/furin";
import { Elysia, t } from "elysia";

import { imageCleanupPlugin } from "../../plugins/image.plugin";
import { localeQuery } from "../locales/model";
import { mcpPlugin } from "../mcp/tools";
import { uuidGuard, versionHeaders } from "../shared";
import { StockSortForbidden } from "./errors";
import * as ProductModel from "./model";
import { productService } from "./service";

const visibility = (user: User | null) =>
  isAdmin(user) ? {} : { status: "PUBLISHED" as const };

const publicItem = ({
  totalStock: _,
  stockCount: _count,
  stockDimension: _dimension,
  version: _version,
  lowestStock: _lowest,
  ...item
}: ProductModel.productListItem): ProductModel.publicListItem => item;

const publicProduct = (
  {
    totalStock: _,
    stockCount: _count,
    stockDimension: _dimension,
    version: _version,
    inventories: _inventories,
    translations,
    category,
    variants,
    ...product
  }: ProductModel.productResult,
  locale: string,
): ProductModel.publicProductResult => ({
  ...product,
  ...(translations[
    locale
  ] as ProductModel.productResult["translations"][string]),
  category: {
    id: category.id,
    name: category.name[locale] as string,
    attributes: category.attributes.map((attribute) => ({
      id: attribute.id,
      name: attribute.name[locale] as string,
      values: attribute.values.map((value) => ({
        id: value.id,
        value: value.value[locale] as string,
      })),
    })),
  },
  variants: variants.map(
    ({
      available: _available,
      stock: _stock,
      attributeValues,
      ...variant
    }) => ({
      ...variant,
      attributeValues: attributeValues.map((value) => ({
        ...value,
        value: value.value[locale] as string,
      })),
    }),
  ),
});

export const productsRouter = new Elysia({
  normalize: false,
  name: "products",
  prefix: "/products",
  tags: ["Products"],
})
  .use(drizzleErrorPlugin)
  .use(imageCleanupPlugin)
  .use(betterAuthPlugin)
  .use(cdnPlugin)
  .use(furinInvalidate())
  .use(mcpPlugin)
  .get(
    "/",
    {
      access: "optional",
      cdn: "products",
      query: ProductModel.getQuery,
      response: {
        200: t.Array(
          t.Union([ProductModel.productListItem, ProductModel.publicListItem]),
        ),
      },
      mcp: {
        name: "list_products",
        audience: ["admin", "shop"],
        description:
          'List products. Use for product search, ranking and stock questions; use get_product only with an id from it. Prices are in euro cents. Example: { locale: "fr", take: 5 }.',
      },
    },
    async ({ query, user }) => {
      if (
        (query.sortBy === "stock" || query.sortBy === "level") &&
        !isAdmin(user)
      ) {
        return new StockSortForbidden();
      }
      const products = await productService.get({
        ...query,
        ...(isAdmin(user) ? {} : { status: "PUBLISHED" }),
      });
      return products instanceof Error || isAdmin(user)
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
    async ({ query, user }) =>
      await productService.count({ ...query, ...visibility(user) }),
  )
  .get(
    "/facets",
    {
      access: "admin",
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
      access: "admin",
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
      invalidate("/inventories/:id/products");
      return await productService.post(body);
    },
  )
  .patch(
    "/bulk",
    {
      access: "admin",
      body: ProductModel.bulkPatchBody,
      response: {
        200: ProductModel.bulkPatchResult,
      },
      mcp: {
        name: "update_products_status",
        description:
          "Set one status (DRAFT, PUBLISHED or ARCHIVED) on several products at once. ids come from list_products.",
      },
    },
    async ({ body, invalidate }) => {
      invalidate("/products");
      invalidate("/products/facets");
      invalidate("/inventories");
      invalidate("/inventories/facets");
      invalidate("/inventories/:id");
      return await productService.bulkPatch(body);
    },
  )
  .get(
    "/slug/:slug",
    {
      access: "optional",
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
        description: "Return one product by its URL slug.",
      },
    },
    async ({ params, query, user }) => {
      const product = await productService.getBySlug({
        ...params,
        ...query,
        ...visibility(user),
      });
      return product instanceof Error || isAdmin(user)
        ? product
        : publicProduct(product, query.locale);
    },
  )
  .guard({ schema: "merge", params: uuidGuard })
  .get(
    "/:id",
    {
      access: "optional",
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
    async ({ params, query, user }) => {
      const product = await productService.getById({
        ...params,
        ...query,
        ...visibility(user),
      });
      return product instanceof Error || isAdmin(user)
        ? product
        : publicProduct(product, query.locale);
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
    async ({ params, query, user }) =>
      await productService.getComments({
        ...params,
        ...query,
        ...visibility(user),
      }),
  )
  .patch(
    "/:id",
    {
      access: "admin",
      body: ProductModel.patchBody,
      headers: versionHeaders,
      response: {
        200: ProductModel.productResult,
      },
      imageCleanup: true,
      mcp: {
        name: "update_product",
        description:
          "Update a product's fields, variants, inventories and collections in one atomic call. Prices are in euro cents. Pass x-version from get_product; a stale version is rejected.",
      },
    },
    async ({ params, body, headers, invalidate }) => {
      invalidate("/products");
      invalidate("/products/facets");
      invalidate("/inventories");
      invalidate("/inventories/facets");
      invalidate("/inventories/:id");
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
      access: "admin",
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
      invalidate("/inventories/:id/products");
      return await productService.delete(params);
    },
  );
