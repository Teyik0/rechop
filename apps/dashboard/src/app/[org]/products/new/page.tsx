import { productKind } from "@rechop/server/modules/products/model";
import { Await, defer, defineRoute } from "@teyik0/furin";
import { t } from "elysia";

import { Page } from "../../../../components/page";
import { PlanLimit } from "../../../../components/plan-limit";
import { EditorSkeleton } from "../../../../components/skeletons";
import { api } from "../../../../lib/api";
import { organizationSlug } from "../../../../lib/organization";
import { m } from "../../../../paraglide/messages";
import { PackEditor } from "../components/pack-editor";
import { ProductEditor } from "../components/product-editor";

export const route = defineRoute("/$org/products/new/")
  .config({
    mode: "ssr",
    params: t.Object({ org: organizationSlug }),
    query: t.Object({ kind: t.Optional(productKind) }),
  })
  .loader(({ headers: { cookie }, catalogLocale, query }) => {
    const pack = query.kind === "BUNDLE";
    const options = (async () => {
      const locale = await catalogLocale;
      const [categories, collections, subscription, seller] = await Promise.all(
        [
          api.categories.get({
            query: { locale, take: 100 },
            headers: { cookie },
          }),
          api.collections.get({ headers: { cookie } }),
          api.subscription.get({ headers: { cookie } }),
          api.seller.get({ headers: { cookie } }),
        ],
      );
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
        vatExempt: seller.data?.vatExempt,
      };
    })();
    return defer({ options, pack });
  })
  .head(({ pack }) => ({
    meta: [
      { title: `${pack ? m.products_new_pack() : m.products_new()} — Rechop` },
    ],
  }))
  .page(({ options, pack }) => (
    <Page
      parents={[{ label: m.common_nav_products(), to: "/products" }]}
      title={pack ? m.products_new_pack() : m.products_new()}
    >
      <Await fallback={<EditorSkeleton />} key={String(pack)} resolve={options}>
        {({ categories, collections, subscription, vatExempt }) => (
          <PlanLimit of="products" subscription={subscription}>
            {pack ? (
              <PackEditor
                initialCollections={collections}
                vatExempt={vatExempt}
              />
            ) : (
              <ProductEditor
                initialCategories={categories}
                initialCollections={collections}
                vatExempt={vatExempt}
              />
            )}
          </PlanLimit>
        )}
      </Await>
    </Page>
  ));
