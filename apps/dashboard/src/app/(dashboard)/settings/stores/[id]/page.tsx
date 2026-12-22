import { defineRoute, notFound } from "@teyik0/furin";
import { t } from "elysia";

import { Page } from "../../../../../components/page";
import { api } from "../../../../../lib/api";
import { StoreEditor } from "../components/store-editor";

export const route = defineRoute("/(dashboard)/settings/stores/$id/")
  .config({ mode: "ssr", params: t.Object({ id: t.String() }) })
  .loader(async ({ headers: { cookie }, params }) => {
    const [store, pools] = await Promise.all([
      api.stores({ storeId: params.id }).get({ headers: { cookie } }),
      api["stock-pools"].get({ headers: { cookie } }),
    ]);
    if (store.error) {
      if (store.error.status === 404 || store.error.status === 422) {
        notFound();
      }
      throw store.error;
    }
    if (pools.error) {
      throw pools.error;
    }
    return { pools: pools.data, store: store.data };
  })
  .head(({ store }) => ({ meta: [{ title: `${store.name} — Rechop` }] }))
  .page(({ pools, store }) => (
    <Page
      parents={[
        { label: "Settings", to: "/settings" },
        { label: "Stores", to: "/settings/stores" },
      ]}
      title={store.name}
    >
      <StoreEditor key={store.id} pools={pools} store={store} />
    </Page>
  ));
