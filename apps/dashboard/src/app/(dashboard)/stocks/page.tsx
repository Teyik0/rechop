import { Await, defer, defineRoute } from "@teyik0/furin";

import { Page } from "../../../components/page";
import { ListSkeleton } from "../../../components/skeletons";
import { api } from "../../../lib/api";
import { StockProducts } from "./components/stock-products";
import {
  listQuery,
  pageQuery,
  stocksQuery,
  StocksTable,
} from "./components/stocks-table";

export const route = defineRoute("/(dashboard)/stocks/")
  .config({ mode: "ssr", query: stocksQuery })
  .loader(({ headers: { cookie }, query }) => {
    const facets = (async () => {
      const [stocks, counts] = await Promise.all([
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
      if (counts.error) {
        throw counts.error;
      }
      return counts.data;
    })();
    return defer({ facets });
  })
  .head(() => ({ meta: [{ title: "Stocks — Spice World" }] }))
  .page(({ facets, query }) => (
    <Page title="Stocks">
      <Await fallback={<ListSkeleton />} resolve={facets}>
        {(loaded) => <StocksTable facets={loaded} query={query} />}
      </Await>
      <StockProducts query={query} />
    </Page>
  ));
