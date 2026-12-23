import { defineRoute, notFound } from "@teyik0/furin";
import { t } from "elysia";

import { Page } from "../../../../../components/page";
import { api } from "../../../../../lib/api";
import { StoreEditor } from "../components/store-editor";

export const route = defineRoute("/(dashboard)/settings/stores/$id/")
  .config({ mode: "ssr", params: t.Object({ id: t.String() }) })
  .loader(async ({ headers: { cookie }, params }) => {
    const [stores, pools, locations] = await Promise.all([
      api.stores.get.live({ headers: { cookie } }),
      api["stock-pools"].get({ headers: { cookie } }),
      api.locations.get({ headers: { cookie } }),
    ]);
    if (stores.error) {
      throw stores.error;
    }
    if (pools.error) {
      throw pools.error;
    }
    if (locations.error) {
      throw locations.error;
    }
    const store = stores.data.find(({ id }) => id === params.id);
    if (!store) {
      notFound();
    }
    return {
      locations: locations.data,
      pools: pools.data,
      store,
      stores: stores.data,
    };
  })
  .head(({ store }) => ({ meta: [{ title: `${store.name} — Rechop` }] }))
  .page(({ locations, pools, store }) => (
    <Page
      parents={[
        { label: "Settings", to: "/settings" },
        { label: "Stores", to: "/settings/stores" },
      ]}
      title={store.name}
    >
      <StoreEditor
        key={store.id}
        locations={locations}
        pools={pools}
        store={store}
      />
    </Page>
  ));
