import type * as ProductModel from "@rechop/server/modules/products/model";
import { Await, defer, defineRoute } from "@teyik0/furin";
import { useQuery } from "@teyik0/furin/client";
import type { ComponentProps } from "react";

import { Page } from "../../../components/page";
import { ListSkeleton } from "../../../components/skeletons";
import { Stats } from "../../../components/stats";
import { api } from "../../../lib/api";
import { formatCount } from "../../../lib/format";
import { QuickEditProvider } from "./components/product-quick-edit";
import type { ProductsQuery } from "./components/products-query";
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
    const {
      name,
      categories: picked,
      status,
      stock,
      bundleOnly,
      kind,
      assortment,
    } = listQuery(query);
    const list = (async () => {
      const [locale, stores] = await Promise.all([
        defaultLocale,
        api.stores.get({ headers: { cookie } }),
      ]);
      if (stores.error) {
        throw stores.error;
      }
      const store =
        stores.data.find(({ id }) => id === query.storeId) ?? stores.data[0];
      const listed = listQuery({
        ...query,
        storeId: store?.id,
        assortment: store ? assortment : undefined,
        sortBy:
          store || !query.sortBy?.startsWith("price")
            ? query.sortBy
            : undefined,
      });
      const counted = {
        locale,
        name,
        categories: picked,
        status,
        kind,
        stock,
        bundleOnly,
        storeId: listed.storeId,
        assortment: listed.assortment,
      };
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
          query: counted,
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
        counted,
        facets: facets.data,
        listed,
        store,
        stores: stores.data,
      };
    })();
    return defer({ list });
  })
  .head(() => ({ meta: [{ title: "Products — Rechop" }] }))
  .page(({ list, query }) => (
    <ProductsQueryProvider query={query}>
      <QuickEditProvider>
        <Page title="Products">
          <Await fallback={<ListSkeleton />} resolve={list}>
            {(loaded, stale) => <ProductsList {...loaded} stale={stale} />}
          </Await>
        </Page>
      </QuickEditProvider>
    </ProductsQueryProvider>
  ));

function ProductsList({
  categories,
  counted,
  facets: loadedFacets,
  listed,
  stale,
  store,
  stores,
}: Pick<
  ComponentProps<typeof ProductsToolbar>,
  "categories" | "facets" | "stores"
> &
  Pick<ComponentProps<typeof ProductsTable>, "stale" | "store"> & {
    counted: ProductModel.facetsQuery;
    listed: ProductsQuery;
  }) {
  const { data: facets = loadedFacets } = useQuery(
    api.products.facets.get.live({ query: counted }),
  );
  return (
    <>
      <Stats items={statsOf(facets.stats)} />
      <ProductsToolbar
        categories={categories}
        facets={facets}
        store={store}
        stores={stores}
      />
      <ProductsTable
        categories={categories}
        facets={facets}
        query={listed}
        stale={stale}
        store={store}
      />
    </>
  );
}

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
