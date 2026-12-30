import { Await, defer, defineRoute } from "@teyik0/furin";
import { t } from "elysia";

import { Page } from "../../../../components/page";
import { ListSkeleton } from "../../../../components/skeletons";
import { api } from "../../../../lib/api";
import { organizationSlug } from "../../../../lib/organization";
import { m } from "../../../../paraglide/messages";
import { LocationsTable } from "./components/locations-table";

export const route = defineRoute("/$org/settings/locations/")
  .config({ mode: "ssr", params: t.Object({ org: organizationSlug }) })
  .loader(({ headers: { cookie } }) => {
    const list = (async () => {
      const [locations, stores] = await Promise.all([
        api.locations.get.live({ headers: { cookie } }),
        api.stores.get.live({ headers: { cookie } }),
      ]);
      if (locations.error) {
        throw locations.error;
      }
      if (stores.error) {
        throw stores.error;
      }
      return {};
    })();
    return defer({ list });
  })
  .head(() => ({ meta: [{ title: `${m.common_nav_locations()} — Rechop` }] }))
  .page(({ list }) => (
    <Page
      parents={[{ label: m.common_nav_settings(), to: "/settings" }]}
      title={m.common_nav_locations()}
    >
      <Await fallback={<ListSkeleton />} resolve={list}>
        {() => <LocationsTable />}
      </Await>
    </Page>
  ));
