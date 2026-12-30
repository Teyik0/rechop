import { Await, defer, defineRoute } from "@teyik0/furin";
import { t } from "elysia";

import { Page } from "../../../components/page";
import { ListSkeleton } from "../../../components/skeletons";
import { api } from "../../../lib/api";
import { organizationSlug } from "../../../lib/organization";
import { m } from "../../../paraglide/messages";
import {
  Discounts,
  discountsQuery,
  DiscountStats,
  pageQuery,
} from "./components/discounts-table";

export const route = defineRoute("/$org/discounts/")
  .config({
    mode: "ssr",
    params: t.Object({ org: organizationSlug }),
    query: discountsQuery,
  })
  .loader(({ headers: { cookie }, query }) => {
    const listed = { ...query };
    const list = (async () => {
      const [discounts, facets] = await Promise.all([
        api.discounts.get.live({
          query: pageQuery(listed),
          headers: { cookie },
        }),
        api.discounts.facets.get.live({
          query: { q: listed.q },
          headers: { cookie },
        }),
      ]);
      if (discounts.error) {
        throw discounts.error;
      }
      if (facets.error) {
        throw facets.error;
      }
      return { facets: facets.data, listed };
    })();
    return defer({ list });
  })
  .head(() => ({ meta: [{ title: `${m.common_nav_discounts()} — Rechop` }] }))
  .page(({ list, query }) => (
    <Page title={m.common_nav_discounts()}>
      <Await fallback={<ListSkeleton />} resolve={list}>
        {({ facets, listed }, stale) => (
          <>
            <DiscountStats facets={facets} />
            <Discounts
              facets={facets}
              listed={listed}
              query={query}
              stale={stale}
            />
          </>
        )}
      </Await>
    </Page>
  ));
