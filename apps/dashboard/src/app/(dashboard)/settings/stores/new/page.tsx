import { defineRoute } from "@teyik0/furin";

import { Page } from "../../../../../components/page";
import { api } from "../../../../../lib/api";
import { StoreEditor } from "../components/store-editor";

export const route = defineRoute("/(dashboard)/settings/stores/new/")
  .config({ mode: "ssr" })
  .loader(async ({ headers: { cookie }, redirect }) => {
    const [stores, pools, team] = await Promise.all([
      api.stores.get.live({ headers: { cookie } }),
      api["stock-pools"].get({ headers: { cookie } }),
      api.organization.team.get({ headers: { cookie } }),
    ]);
    if (stores.error) {
      throw stores.error;
    }
    if (pools.error) {
      throw pools.error;
    }
    if (team.error) {
      throw team.error;
    }
    if (team.data.me.role !== "owner") {
      throw redirect("/settings/stores");
    }
    return { pools: pools.data, stores: stores.data };
  })
  .head(() => ({ meta: [{ title: "New Store — Rechop" }] }))
  .page(({ pools }) => (
    <Page
      parents={[
        { label: "Settings", to: "/settings" },
        { label: "Stores", to: "/settings/stores" },
      ]}
      title="New Store"
    >
      <StoreEditor pools={pools} />
    </Page>
  ));
