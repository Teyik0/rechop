import { defineRoute } from "@teyik0/furin";
import { t } from "elysia";

import { Page } from "../../../../../components/page";
import { PlanLimit } from "../../../../../components/plan-limit";
import { api } from "../../../../../lib/api";
import { localized, organizationPage } from "../../../../../lib/links";
import { organizationSlug } from "../../../../../lib/organization";
import { m } from "../../../../../paraglide/messages";
import { StoreEditor } from "../components/store-editor";

export const route = defineRoute("/$org/settings/stores/new/")
  .config({ mode: "ssr", params: t.Object({ org: organizationSlug }) })
  .loader(async ({ headers: { cookie }, params, redirect }) => {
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
      throw redirect(
        localized(organizationPage(params.org, "/settings/stores")),
      );
    }
    return {
      locations: locations.data,
      stores: stores.data,
      subscription: subscription.data,
    };
  })
  .head(() => ({ meta: [{ title: `${m.stores_new()} — Rechop` }] }))
  .page(({ subscription }) => (
    <Page
      parents={[
        { label: m.common_nav_settings(), to: "/settings" },
        { label: m.common_nav_stores(), to: "/settings/stores" },
      ]}
      title={m.stores_new()}
    >
      <PlanLimit of="stores" subscription={subscription}>
        <StoreEditor />
      </PlanLimit>
    </Page>
  ));
