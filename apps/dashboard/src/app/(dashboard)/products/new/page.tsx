import { defer, defineRoute } from "@teyik0/furin";

import { Deferred, EditorSkeleton } from "../../../../components/deferred";
import { Page } from "../../../../components/page";
import { api } from "../../../../lib/api";
import { ProductEditor } from "../components/product-editor";

export const route = defineRoute("/(dashboard)/products/new/")
  .config({ mode: "ssr" })
  .loader(({ headers: { cookie } }) => {
    const options = (async () => {
      const [categories, collections] = await Promise.all([
        api.categories.get({ query: { take: 100 }, headers: { cookie } }),
        api.collections.get({ headers: { cookie } }),
      ]);
      if (categories.error) {
        throw categories.error;
      }
      if (collections.error) {
        throw collections.error;
      }
      return { categories: categories.data, collections: collections.data };
    })();
    return defer({ options });
  })
  .head(() => ({ meta: [{ title: "New Product — Spice World" }] }))
  .page(({ options }) => (
    <Page
      parents={[{ label: "Products", to: "/products" }]}
      title="New Product"
    >
      <Deferred fallback={<EditorSkeleton />} resolve={options}>
        {({ categories, collections }) => (
          <ProductEditor
            initialCategories={categories}
            initialCollections={collections}
          />
        )}
      </Deferred>
    </Page>
  ));
