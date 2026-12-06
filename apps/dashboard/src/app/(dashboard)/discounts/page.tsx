import { Await, defer, defineRoute } from "@teyik0/furin";

import { Page } from "../../../components/page";
import { ListSkeleton } from "../../../components/skeletons";
import { api } from "../../../lib/api";
import {
  Discounts,
  discountsQuery,
  DiscountStats,
  pageQuery,
} from "./components/discounts-table";

export const route = defineRoute("/(dashboard)/discounts/")
  .config({ mode: "ssr", query: discountsQuery })
  .loader(({ headers: { cookie }, query }) => {
    const facets = (async () => {
      const [discounts, counts] = await Promise.all([
        api.discounts.get.live({
          query: pageQuery(query),
          headers: { cookie },
        }),
        api.discounts.facets.get.live({
          query: { q: query.q },
          headers: { cookie },
        }),
      ]);
      if (discounts.error) {
        throw discounts.error;
      }
      if (counts.error) {
        throw counts.error;
      }
      return counts.data;
    })();
    return defer({ facets });
  })
  .head(() => ({ meta: [{ title: "Discounts — Spice World" }] }))
  .page(({ facets, query }) => (
    <Page title="Discounts">
      <Await fallback={<ListSkeleton />} resolve={facets}>
        {(loaded) => (
          <>
            <DiscountStats facets={loaded} />
            <Discounts facets={loaded} query={query} />
          </>
        )}
      </Await>
    </Page>
  ));
