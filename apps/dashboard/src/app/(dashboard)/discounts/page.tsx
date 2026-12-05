import { defineRoute } from "@teyik0/furin";

import { Page } from "../../../components/page";
import { api } from "../../../lib/api";
import {
  Discounts,
  discountsQuery,
  DiscountStats,
  pageQuery,
} from "./components/discounts-table";

export const route = defineRoute("/(dashboard)/discounts/")
  .config({ mode: "ssr", query: discountsQuery })
  .loader(async ({ headers: { cookie }, query }) => {
    const [discounts, facets] = await Promise.all([
      api.discounts.get.live({ query: pageQuery(query), headers: { cookie } }),
      api.discounts.facets.get.live({
        query: { q: query.q },
        headers: { cookie },
      }),
    ]);
    if (discounts.error) {
      throw discounts.error;
    }
    if (facets.error) {
      throw facets.error;
    }
    return { facets: facets.data };
  })
  .head(() => ({ meta: [{ title: "Discounts — Spice World" }] }))
  .page(({ facets, query }) => (
    <Page title="Discounts">
      <DiscountStats facets={facets} />
      <Discounts facets={facets} query={query} />
    </Page>
  ));
