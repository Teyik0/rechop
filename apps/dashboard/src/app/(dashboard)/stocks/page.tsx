import { defineRoute } from "@teyik0/furin";

import { Page } from "../../../components/page";
import { api } from "../../../lib/api";
import { StockProducts } from "./components/stock-products";
import {
  listQuery,
  pageQuery,
  stocksQuery,
  StocksTable,
} from "./components/stocks-table";

export const route = defineRoute("/(dashboard)/stocks/")
  .config({ mode: "ssr", query: stocksQuery, loaderDeps: listQuery })
  .loader(async ({ headers: { cookie }, query }) => {
    const [stocks, facets] = await Promise.all([
      api.inventories.get.live({
        query: pageQuery(query),
        headers: { cookie },
      }),
      api.inventories.facets.get.live({
        query: listQuery(query),
        headers: { cookie },
      }),
    ]);
    if (stocks.error) {
      throw stocks.error;
    }
    if (facets.error) {
      throw facets.error;
    }
    return { stocks: stocks.data, facets: facets.data };
  })
  .head(() => ({ meta: [{ title: "Stocks — Spice World" }] }))
  .page(({ facets, query }) => (
    <Page title="Stocks">
      <StocksTable facets={facets} query={query} />
      <StockProducts query={query} />
    </Page>
  ));
