import { uuid } from "@rechop/server/modules/shared";
import { defineRoute, notFound } from "@teyik0/furin";
import { t } from "elysia";

import { Page } from "../../../../components/page";
import { api } from "../../../../lib/api";
import { OrderView } from "../components/order-view";

export const route = defineRoute("/(dashboard)/orders/$id/")
  .config({ mode: "ssr", params: t.Object({ id: uuid }) })
  .loader(async ({ headers: { cookie }, params }) => {
    const [{ data, error }, locations] = await Promise.all([
      api.orders({ id: params.id }).get({ headers: { cookie } }),
      api.locations.get.live({ headers: { cookie } }),
    ]);
    if (error) {
      if (error.status === 404) {
        notFound();
      }
      throw error;
    }
    if (locations.error) {
      throw locations.error;
    }
    return { order: data };
  })
  .head(({ order }) => ({
    meta: [{ title: `Order #${order.number} — Rechop` }],
  }))
  .page(({ order }) => (
    <Page
      parents={[{ label: "Orders", to: "/orders" }]}
      title={`#${order.number}`}
    >
      <OrderView initial={order} key={order.id} />
    </Page>
  ));
