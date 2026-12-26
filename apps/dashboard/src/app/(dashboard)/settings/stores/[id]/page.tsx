import { defineRoute, notFound } from "@teyik0/furin";
import { t } from "elysia";

import { Page } from "../../../../../components/page";
import { api } from "../../../../../lib/api";
import { StoreEditor } from "../components/store-editor";

export const route = defineRoute("/(dashboard)/settings/stores/$id/")
  .config({ mode: "ssr", params: t.Object({ id: t.String() }) })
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
        { label: "Settings", to: "/settings" },
        { label: "Stores", to: "/settings/stores" },
      ]}
      title={store.name}
    >
      <StoreEditor key={store.id} store={store} />
    </Page>
  ));
