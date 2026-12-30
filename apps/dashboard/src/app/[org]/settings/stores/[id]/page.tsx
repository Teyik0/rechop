import { defineRoute, notFound } from "@teyik0/furin";
import { t } from "elysia";

import { Page } from "../../../../../components/page";
import { api } from "../../../../../lib/api";
import { organizationSlug } from "../../../../../lib/organization";
import { m } from "../../../../../paraglide/messages";
import { StoreEditor } from "../components/store-editor";

export const route = defineRoute("/$org/settings/stores/$id/")
  .config({
    mode: "ssr",
    params: t.Object({ org: organizationSlug, id: t.String() }),
  })
  .loader(async ({ headers: { cookie }, params }) => {
    const [store, stores, locations] = await Promise.all([
      api.stores({ storeId: params.id }).get.live({ headers: { cookie } }),
      api.stores.get.live({ headers: { cookie } }),
      api.locations.get.live({ headers: { cookie } }),
    ]);
    if (store.error) {
      if (store.error.status === 404 || store.error.status === 422) {
        notFound();
      }
      throw store.error;
    }
    if (stores.error) {
      throw stores.error;
    }
    if (locations.error) {
      throw locations.error;
    }
    return {
      locations: locations.data,
      store: store.data,
      stores: stores.data,
    };
  })
  .head(({ store }) => ({ meta: [{ title: `${store.name} — Rechop` }] }))
  .page(({ store }) => (
    <Page
      parents={[
        { label: m.common_nav_settings(), to: "/settings" },
        { label: m.common_nav_stores(), to: "/settings/stores" },
      ]}
      title={store.name}
    >
      <StoreEditor key={store.id} store={store} />
    </Page>
  ));
