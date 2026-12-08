import { adminCategory } from "@spice-world/server/modules/categories/model";
import { resolveCategory } from "@spice-world/server/modules/locales/resolve";
import { adminView } from "@spice-world/server/modules/products/model";
import { Await, defer, defineRoute, notFound } from "@teyik0/furin";
import { t } from "elysia";

import { Page } from "../../../../components/page";
import { EditorSkeleton } from "../../../../components/skeletons";
import { api } from "../../../../lib/api";
import { ProductEditor } from "../components/product-editor";
import { productView } from "../components/product-view";

export const route = defineRoute("/(dashboard)/products/$slug/")
  .config({ mode: "ssr", params: t.Object({ slug: t.String() }) })
  .loader(async ({ headers: { cookie }, locale: defaultLocale, params }) => {
    const locale = await defaultLocale;
    const lists = (async () => {
      try {
        const results = await Promise.all([
          api.categories.get({
            query: { locale, take: 100 },
            headers: { cookie },
          }),
          api.collections.get({ headers: { cookie } }),
        ]);
        return { results };
      } catch (error) {
        return { error };
      }
    })();
    const product = await api.products
      .slug(params)
      .get({ query: { locale }, headers: { cookie } });
    if (product.error) {
      if (product.error.status === 404) {
        notFound();
      }
      throw product.error;
    }
    const { categoryId, id: productId } = product.data;
    const bundles = (async () => {
      const { data, error } = await api.products.get({
        query: { locale, contains: productId, take: 100 },
        headers: { cookie },
      });
      if (error) {
        throw error;
      }
      return data.map(adminView);
    })();
    const options = (async () => {
      const settled = await lists;
      if ("error" in settled) {
        throw settled.error;
      }
      const [categories, collections] = settled.results;
      if (categories.error) {
        throw categories.error;
      }
      if (collections.error) {
        throw collections.error;
      }
      if (categories.data.some(({ id }) => id === categoryId)) {
        return { categories: categories.data, collections: collections.data };
      }
      const current = await api
        .categories({ id: categoryId })
        .get({ query: { locale }, headers: { cookie } });
      if (current.error) {
        throw current.error;
      }
      return {
        categories: [
          ...categories.data,
          resolveCategory(adminCategory(current.data), locale),
        ],
        collections: collections.data,
      };
    })();
    return defer({
      bundles,
      options,
      product: productView(adminView(product.data), locale),
    });
  })
  .head(({ product }) => ({
    meta: [{ title: `${product.name} — Spice World` }],
  }))
  .page(({ bundles, options, product }) => (
    <Page
      parents={[{ label: "Products", to: "/products" }]}
      title={product.name}
    >
      <Await fallback={<EditorSkeleton />} key={product.id} resolve={options}>
        {({ categories, collections }) => (
          <ProductEditor
            bundles={bundles}
            initialCategories={categories}
            initialCollections={collections}
            product={product}
          />
        )}
      </Await>
    </Page>
  ));
