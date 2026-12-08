import { Await, defer, defineRoute } from "@teyik0/furin";

import { Page } from "../../../../components/page";
import { EditorSkeleton } from "../../../../components/skeletons";
import { api } from "../../../../lib/api";
import { ProductEditor } from "../components/product-editor";

export const route = defineRoute("/(dashboard)/products/new/")
  .config({ mode: "ssr" })
  .loader(({ headers: { cookie }, locale: defaultLocale }) => {
    const options = (async () => {
      const locale = await defaultLocale;
      const [categories, collections] = await Promise.all([
        api.categories.get({
          query: { locale, take: 100 },
          headers: { cookie },
        }),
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
      <Await fallback={<EditorSkeleton />} resolve={options}>
        {({ categories, collections }) => (
          <ProductEditor
            initialCategories={categories}
            initialCollections={collections}
          />
        )}
      </Await>
    </Page>
  ));
