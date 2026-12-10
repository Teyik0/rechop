import type * as ProductModel from "@spice-world/server/modules/products/model";
import { Await, defer, defineRoute } from "@teyik0/furin";
import type { ComponentProps } from "react";

import { Page } from "../../../components/page";
import { ListSkeleton } from "../../../components/skeletons";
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
  .config({ mode: "ssr", query: productsQuery })
  .loader(({ headers: { cookie }, locale: defaultLocale, query }) => {
    const listed = listQuery(query);
    const {
      name,
      categories: picked,
      status,
      stock,
      bundleOnly,
      kind,
    } = listed;
    const list = (async () => {
      const locale = await defaultLocale;
      const [products, categories, facets] = await Promise.all([
        api.products.get.live({
          query: { ...listed, locale, skip: 0, take: PAGE_SIZE },
          headers: { cookie },
        }),
        api.categories.get({
          query: { locale, take: 100 },
          headers: { cookie },
        }),
        api.products.facets.get.live({
          query: {
            locale,
            name,
            categories: picked,
            status,
            kind,
            stock,
            bundleOnly,
          },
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
      return {
        categories: categories.data,
        facets: facets.data,
        listed,
      };
    })();
    return defer({ list });
  })
  .head(() => ({ meta: [{ title: "Products — Spice World" }] }))
  .page(({ list, query }) => (
    <ProductsQueryProvider query={query}>
      <QuickEditProvider>
        <Page title="Products">
          <Await fallback={<ListSkeleton />} resolve={list}>
            {({ categories, facets, listed }, stale) => (
              <>
                <Stats items={statsOf(facets.stats)} />
                <ProductsToolbar categories={categories} facets={facets} />
                <ProductsTable
                  categories={categories}
                  facets={facets}
                  key={JSON.stringify(listed)}
                  query={listed}
                  stale={stale}
                />
              </>
            )}
          </Await>
        </Page>
      </QuickEditProvider>
    </ProductsQueryProvider>
  ));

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
