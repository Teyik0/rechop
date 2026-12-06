import { adminView } from "@spice-world/server/modules/products/model";
import { defer, defineRoute, notFound } from "@teyik0/furin";
import { t } from "elysia";

import { Deferred, EditorSkeleton } from "../../../../components/deferred";
import { Page } from "../../../../components/page";
import { api } from "../../../../lib/api";
import { ProductEditor } from "../components/product-editor";

export const route = defineRoute("/(dashboard)/products/$slug/")
  .config({ mode: "ssr", params: t.Object({ slug: t.String() }) })
  .loader(async ({ headers: { cookie }, params }) => {
    const lists = Promise.all([
      api.categories.get({ query: { take: 100 }, headers: { cookie } }),
      api.collections.get({ headers: { cookie } }),
    ]);
    const product = await api.products
      .slug(params)
      .get({ headers: { cookie } });
    if (product.error) {
      if (product.error.status === 404) {
        notFound();
      }
      throw product.error;
    }
    const { categoryId } = product.data;
    const options = (async () => {
      const [categories, collections] = await lists;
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
        .get({ headers: { cookie } });
      if (current.error) {
        throw current.error;
      }
      return {
        categories: [...categories.data, current.data],
        collections: collections.data,
      };
    })();
    return defer({ options, product: adminView(product.data) });
  })
  .head(({ product }) => ({
    meta: [{ title: `${product.name} — Spice World` }],
  }))
  .page(({ options, product }) => (
    <Page
      parents={[{ label: "Products", to: "/products" }]}
      title={product.name}
    >
      <Deferred
        fallback={<EditorSkeleton />}
        key={product.id}
        resolve={options}
      >
        {({ categories, collections }) => (
          <ProductEditor
            initialCategories={categories}
            initialCollections={collections}
            product={product}
          />
        )}
      </Deferred>
    </Page>
  ));
