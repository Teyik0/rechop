import { productKind } from "@rechop/server/modules/products/model";
import { Await, defer, defineRoute } from "@teyik0/furin";
import { t } from "elysia";

import { Page } from "../../../../components/page";
import { PlanLimit } from "../../../../components/plan-limit";
import { EditorSkeleton } from "../../../../components/skeletons";
import { api } from "../../../../lib/api";
import { PackEditor } from "../components/pack-editor";
import { ProductEditor } from "../components/product-editor";

export const route = defineRoute("/(dashboard)/products/new/")
  .config({
    mode: "ssr",
    query: t.Object({ kind: t.Optional(productKind) }),
  })
  .loader(({ headers: { cookie }, locale: defaultLocale, query }) => {
    const pack = query.kind === "BUNDLE";
    const options = (async () => {
      const locale = await defaultLocale;
      const [categories, collections, subscription] = await Promise.all([
        api.categories.get({
          query: { locale, take: 100 },
          headers: { cookie },
        }),
        api.collections.get({ headers: { cookie } }),
        api.subscription.get({ headers: { cookie } }),
      ]);
      if (categories.error) {
        throw categories.error;
      }
      if (collections.error) {
        throw collections.error;
      }
      if (subscription.error) {
        throw subscription.error;
      }
      return {
        categories: categories.data,
        collections: collections.data,
        subscription: subscription.data,
      };
    })();
    return defer({ options, pack });
  })
  .head(({ pack }) => ({
    meta: [{ title: `New ${pack ? "Pack" : "Product"} — Rechop` }],
  }))
  .page(({ options, pack }) => (
    <Page
      parents={[{ label: "Products", to: "/products" }]}
      title={pack ? "New Pack" : "New Product"}
    >
      <Await fallback={<EditorSkeleton />} key={String(pack)} resolve={options}>
        {({ categories, collections, subscription }) => (
          <PlanLimit of="products" subscription={subscription}>
            {pack ? (
              <PackEditor initialCollections={collections} />
            ) : (
              <ProductEditor
                initialCategories={categories}
                initialCollections={collections}
              />
            )}
          </PlanLimit>
        )}
      </Await>
    </Page>
  ));
