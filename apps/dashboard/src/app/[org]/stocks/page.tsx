import { Await, defer, defineRoute } from "@teyik0/furin";
import { t } from "elysia";

import { Page } from "../../../components/page";
import { ListSkeleton } from "../../../components/skeletons";
import { api } from "../../../lib/api";
import { organizationSlug } from "../../../lib/organization";
import { m } from "../../../paraglide/messages";
import { StockProducts } from "./components/stock-products";
import {
  filtersOf,
  listQuery,
  pageQuery,
  stocksQuery,
  StocksTable,
} from "./components/stocks-table";

export const route = defineRoute("/$org/stocks/")
  .config({
    mode: "ssr",
    params: t.Object({ org: organizationSlug }),
    query: stocksQuery,
  })
  .loader(({ headers: { cookie }, query }) => {
    const listed = listQuery(query);
    const list = (async () => {
      const [stocks, facets, locations] = await Promise.all([
        api.inventories.get.live({
          query: pageQuery(listed),
          headers: { cookie },
        }),
        api.inventories.facets.get.live({
          query: filtersOf(query),
          headers: { cookie },
        }),
        api.locations.get.live({ headers: { cookie } }),
      ]);
      if (stocks.error) {
        throw stocks.error;
      }
      if (facets.error) {
        throw facets.error;
      }
      if (locations.error) {
        throw locations.error;
      }
      return { facets: facets.data, listed };
    })();
    return defer({ list });
  })
  .head(() => ({ meta: [{ title: `${m.common_nav_stocks()} — Rechop` }] }))
  .page(({ list, query }) => (
    <Page title={m.common_nav_stocks()}>
      <Await fallback={<ListSkeleton />} resolve={list}>
        {({ facets, listed }) => (
          <StocksTable facets={facets} listed={listed} query={query} />
        )}
      </Await>
      <StockProducts query={query} />
    </Page>
  ));
