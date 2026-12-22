import { Await, defer, defineRoute } from "@teyik0/furin";

import { Page } from "../../../../components/page";
import { ListSkeleton } from "../../../../components/skeletons";
import { api } from "../../../../lib/api";
import { LocationsTable } from "./components/locations-table";

export const route = defineRoute("/(dashboard)/settings/locations/")
  .config({ mode: "ssr" })
  .loader(({ headers: { cookie } }) => {
    const list = (async () => {
      const [locations, pools] = await Promise.all([
        api.locations.get.live({ headers: { cookie } }),
        api["stock-pools"].get.live({ headers: { cookie } }),
      ]);
      if (locations.error) {
        throw locations.error;
      }
      if (pools.error) {
        throw pools.error;
      }
      return {};
    })();
    return defer({ list });
  })
  .head(() => ({ meta: [{ title: "Locations — Rechop" }] }))
  .page(({ list }) => (
    <Page parents={[{ label: "Settings", to: "/settings" }]} title="Locations">
      <Await fallback={<ListSkeleton />} resolve={list}>
        {() => <LocationsTable />}
      </Await>
    </Page>
  ));
