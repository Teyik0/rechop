import type * as ProductModel from "@spice-world/server/modules/products/model";
import { defer, defineRoute } from "@teyik0/furin";
import type { ComponentProps } from "react";
import { useDeferredValue } from "react";

import { Deferred, ListSkeleton } from "../../../components/deferred";
import { Page } from "../../../components/page";
import { Stats } from "../../../components/stats";
import { api } from "../../../lib/api";
import { formatCount } from "../../../lib/format";
import { QuickEditProvider } from "./components/product-quick-edit";
import {
  listQuery,
  productsQuery,
  ProductsQueryProvider,
} from "./components/products-query";
import { PAGE_SIZE, ProductsTable } from "./components/products-table";
import { ProductsToolbar } from "./components/products-toolbar";

export const route = defineRoute("/(dashboard)/products/")
  .config({ mode: "ssr", query: productsQuery, loaderDeps: listQuery })
  .loader(({ headers: { cookie }, query }) => {
    const { name, categories: picked, status, stock } = query;
    const list = (async () => {
      const [products, categories, facets] = await Promise.all([
        api.products.get.live({
          query: { ...listQuery(query), skip: 0, take: PAGE_SIZE },
          headers: { cookie },
        }),
        api.categories.get({ query: { take: 100 }, headers: { cookie } }),
        api.products.facets.get.live({
          query: { name, categories: picked, status, stock },
          headers: { cookie },
        }),
      ]);
      if (products.error) {
        throw products.error;
      }
      if (categories.error) {
        throw categories.error;
      }
      if (facets.error) {
        throw facets.error;
      }
      return { categories: categories.data, facets: facets.data };
    })();
    return defer({ list });
  })
  .head(() => ({ meta: [{ title: "Products — Spice World" }] }))
  .page(({ list, query }) => {
    const listed = useDeferredValue(query);
    return (
      <ProductsQueryProvider query={query}>
        <QuickEditProvider>
          <Page title="Products">
            <Deferred fallback={<ListSkeleton />} resolve={list}>
              {({ categories, facets }, stale) => (
                <>
                  <Stats items={statsOf(facets.stats)} />
                  <ProductsToolbar categories={categories} facets={facets} />
                  <ProductsTable
                    categories={categories}
                    facets={facets}
                    key={JSON.stringify(listQuery(listed))}
                    query={listed}
                    stale={stale}
                  />
                </>
              )}
            </Deferred>
          </Page>
        </QuickEditProvider>
      </ProductsQueryProvider>
    );
  });

const shareOf = (count: number, all: number) =>
  all ? `${Math.round((count / all) * 100)}%` : undefined;

function statsOf({
  all,
  published,
  draft,
  low,
  out,
}: ProductModel.facets["stats"]): ComponentProps<typeof Stats>["items"] {
  return [
    {
      label: "Products",
      value: formatCount(all),
      hint: `${formatCount(published)} published`,
    },
    { label: "Drafts", value: formatCount(draft) },
    {
      label: "Low Stock",
      value: formatCount(low),
      hint: shareOf(low, all),
      tone: low ? "warning" : undefined,
    },
    {
      label: "Out of Stock",
      value: formatCount(out),
      hint: shareOf(out, all),
      tone: out ? "destructive" : undefined,
    },
  ];
}
