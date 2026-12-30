import { Await, defer, defineRoute } from "@teyik0/furin";
import { t } from "elysia";

import { Page } from "../../../../components/page";
import { RowsSkeleton } from "../../../../components/skeletons";
import { api } from "../../../../lib/api";
import { organizationSlug } from "../../../../lib/organization";
import { m } from "../../../../paraglide/messages";
import { StoresTable } from "./components/stores-table";

export const route = defineRoute("/$org/settings/stores/")
  .config({ mode: "ssr", params: t.Object({ org: organizationSlug }) })
  .loader(({ headers: { cookie } }) => {
    const list = (async () => {
      const [stores, team, locations] = await Promise.all([
        api.stores.get.live({ headers: { cookie } }),
        api.organization.team.get({ headers: { cookie } }),
        api.locations.get.live({ headers: { cookie } }),
      ]);
      if (stores.error) {
        throw stores.error;
      }
      if (team.error) {
        throw team.error;
      }
      if (locations.error) {
        throw locations.error;
      }
      return {
        canCreate: team.data.me.role === "owner",
        locations: locations.data,
        stores: stores.data,
      };
    })();
    return defer({ list });
  })
  .head(() => ({ meta: [{ title: `${m.common_nav_stores()} — Rechop` }] }))
  .page(({ list }) => (
    <Page
      parents={[{ label: m.common_nav_settings(), to: "/settings" }]}
      title={m.common_nav_stores()}
    >
      <Await fallback={<RowsSkeleton />} resolve={list}>
        {({ canCreate }) => <StoresTable canCreate={canCreate} />}
      </Await>
    </Page>
  ));
