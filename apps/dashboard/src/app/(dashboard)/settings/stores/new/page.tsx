import { defineRoute } from "@teyik0/furin";

import { Page } from "../../../../../components/page";
import { PlanLimit } from "../../../../../components/plan-limit";
import { api } from "../../../../../lib/api";
import { StoreEditor } from "../components/store-editor";

export const route = defineRoute("/(dashboard)/settings/stores/new/")
  .config({ mode: "ssr" })
  .loader(async ({ headers: { cookie }, redirect }) => {
    const [stores, locations, team, subscription] = await Promise.all([
      api.stores.get.live({ headers: { cookie } }),
      api.locations.get.live({ headers: { cookie } }),
      api.organization.team.get({ headers: { cookie } }),
      api.subscription.get({ headers: { cookie } }),
    ]);
    if (stores.error) {
      throw stores.error;
    }
    if (locations.error) {
      throw locations.error;
    }
    if (team.error) {
      throw team.error;
    }
    if (subscription.error) {
      throw subscription.error;
    }
    if (team.data.me.role !== "owner") {
      throw redirect("/settings/stores");
    }
    return {
      locations: locations.data,
      stores: stores.data,
      subscription: subscription.data,
    };
  })
  .head(() => ({ meta: [{ title: "New Store — Rechop" }] }))
  .page(({ subscription }) => (
    <Page
      parents={[
        { label: "Settings", to: "/settings" },
        { label: "Stores", to: "/settings/stores" },
      ]}
      title="New Store"
    >
      <PlanLimit of="stores" subscription={subscription}>
        <StoreEditor />
      </PlanLimit>
    </Page>
  ));
