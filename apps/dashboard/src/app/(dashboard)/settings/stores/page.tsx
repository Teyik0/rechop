import { Await, defer, defineRoute } from "@teyik0/furin";

import { Page } from "../../../../components/page";
import { RowsSkeleton } from "../../../../components/skeletons";
import { api } from "../../../../lib/api";
import { StoresTable } from "./components/stores-table";

export const route = defineRoute("/(dashboard)/settings/stores/")
  .config({ mode: "ssr" })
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
  .head(() => ({ meta: [{ title: "Stores — Rechop" }] }))
  .page(({ list }) => (
    <Page parents={[{ label: "Settings", to: "/settings" }]} title="Stores">
      <Await fallback={<RowsSkeleton />} resolve={list}>
        {({ canCreate }) => <StoresTable canCreate={canCreate} />}
      </Await>
    </Page>
  ));
