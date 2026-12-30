import type * as ProductModel from "@rechop/server/modules/products/model";
import { Await, defer, defineRoute } from "@teyik0/furin";
import { useQuery } from "@teyik0/furin/client";
import { t } from "elysia";
import type { ComponentProps } from "react";

import { Page } from "../../../components/page";
import { ListSkeleton, StatsSkeleton } from "../../../components/skeletons";
import { Stats } from "../../../components/stats";
import { api } from "../../../lib/api";
import { formatCount, formatWholePercent, plural } from "../../../lib/format";
import { organizationSlug } from "../../../lib/organization";
import { m } from "../../../paraglide/messages";
import { QuickEditProvider } from "./components/product-quick-edit";
import type { ProductsQuery } from "./components/products-query";
import {
  listQuery,
  productsQuery,
  ProductsQueryProvider,
} from "./components/products-query";
import { PAGE_SIZE, ProductsTable } from "./components/products-table";
import { ProductsToolbar } from "./components/products-toolbar";
import { useFacets } from "./components/use-facets";

export const route = defineRoute("/$org/products/")
  .config({
    mode: "ssr",
    params: t.Object({ org: organizationSlug }),
    query: productsQuery,
  })
  .loader(({ headers: { cookie }, catalogLocale, query }) => {
    const {
      name,
      categories: picked,
      status,
      stock,
      kind,
      assortment,
    } = listQuery(query);
    const list = (async () => {
      const [locale, stores] = await Promise.all([
        catalogLocale,
        api.stores.get.live({ headers: { cookie } }),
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
        storeId: listed.storeId,
        assortment: listed.assortment,
      };
      const [products, categories] = await Promise.all([
        api.products.get.live({
          query: { ...listed, locale, skip: 0, take: PAGE_SIZE },
          headers: { cookie },
        }),
        api.categories.get({
          query: { locale, take: 100 },
          headers: { cookie },
        }),
      ]);
      if (products.error) {
        throw products.error;
      }
      if (categories.error) {
        throw categories.error;
      }
      return {
        categories: categories.data,
        counted,
        listed,
        products: products.data,
        store,
        stores: stores.data,
      };
    })();
    return defer({ list });
  })
  .head(() => ({ meta: [{ title: `${m.common_nav_products()} — Rechop` }] }))
  .page(({ list, query }) => (
    <ProductsQueryProvider query={query}>
      <QuickEditProvider>
        <Page title={m.common_nav_products()}>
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
  listed,
  stale,
  store: loadedStore,
  stores: loadedStores,
}: Pick<ComponentProps<typeof ProductsToolbar>, "categories" | "stores"> &
  Pick<ComponentProps<typeof ProductsTable>, "stale" | "store"> & {
    counted: ProductModel.facetsQuery;
    listed: ProductsQuery;
  }) {
  const { data: live } = useQuery(api.stores.get.live());
  const stores = live ?? loadedStores;
  const store = live?.find(({ id }) => id === loadedStore?.id) ?? loadedStore;
  const { facets, failed, loading, stalled } = useFacets(counted);
  return (
    <>
      {facets || failed ? (
        <div
          aria-busy={loading}
          className="transition-opacity aria-busy:opacity-60"
        >
          <Stats items={statsOf(facets)} />
        </div>
      ) : (
        <StatsSkeleton />
      )}
      <ProductsToolbar
        categories={categories}
        facets={facets}
        stalled={stalled}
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

const shareOf = (part: ProductModel.counted, all: ProductModel.counted) =>
  all.count && !all.more
    ? formatWholePercent(part.count / all.count)
    : undefined;

const STATS = [
  m.common_nav_products,
  m.products_drafts,
  m.common_low_stock,
  m.common_out_of_stock,
];

function statsOf(
  facets: ProductModel.facets | undefined,
): ComponentProps<typeof Stats>["items"] {
  if (!facets) {
    return STATS.map((label) => ({ label: label(), value: "—" }));
  }
  const { all, published, draft, low, out } = facets.stats;
  const stockOf = (
    found: ProductModel.counted,
    tone: "warning" | "destructive",
  ): Omit<ComponentProps<typeof Stats>["items"][number], "label"> =>
    facets.preparing
      ? { value: "—", hint: m.products_recounting() }
      : {
          value: formatCount(found),
          hint: shareOf(found, all),
          tone: found.count ? tone : undefined,
        };
  return [
    {
      label: m.common_nav_products(),
      value: formatCount(all),
      hint: m.products_published_count(plural(published)),
    },
    { label: m.products_drafts(), value: formatCount(draft) },
    { label: m.common_low_stock(), ...stockOf(low, "warning") },
    { label: m.common_out_of_stock(), ...stockOf(out, "destructive") },
  ];
}
