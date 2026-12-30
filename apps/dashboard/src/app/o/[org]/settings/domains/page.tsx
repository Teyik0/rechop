import { Await, defer, defineRoute } from "@teyik0/furin";
import { t } from "elysia";

import { Page } from "../../../../../components/page";
import { ListSkeleton } from "../../../../../components/skeletons";
import { api } from "../../../../../lib/api";
import { m } from "../../../../../paraglide/messages";
import { StoreSites } from "./components/store-sites";

export const route = defineRoute("/o/$org/settings/domains/")
  .config({ mode: "ssr", params: t.Object({ org: t.String() }) })
  .loader(({ headers: { cookie } }) => {
    const sites = (async () => {
      const { data, error } = await api.stores.get.live({
        headers: { cookie },
      });
      if (error) {
        throw error;
      }
      return data;
    })();
    return defer({ sites });
  })
  .head(() => ({ meta: [{ title: `${m.common_nav_domains()} — Rechop` }] }))
  .page(({ sites }) => (
    <Page
      parents={[{ label: m.common_nav_settings(), to: "/settings" }]}
      title={m.common_nav_domains()}
    >
      <Await fallback={<ListSkeleton />} resolve={sites}>
        {() => <StoreSites />}
      </Await>
    </Page>
  ));
