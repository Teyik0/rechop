import { uuid } from "@spice-world/server/modules/shared";
import { defineRoute, notFound } from "@teyik0/furin";
import { t } from "elysia";

import { Page } from "../../../../components/page";
import { api } from "../../../../lib/api";
import { OrderView } from "../components/order-view";

export const route = defineRoute("/(dashboard)/orders/$id/")
  .config({ mode: "ssr", params: t.Object({ id: uuid }) })
  .loader(async ({ headers: { cookie }, params }) => {
    const { data, error } = await api
      .orders(params)
      .get({ headers: { cookie } });
    if (error) {
      if (error.status === 404) {
        notFound();
      }
      throw error;
    }
    return { order: data };
  })
  .head(({ order }) => ({
    meta: [{ title: `Order #${order.number} — Spice World` }],
  }))
  .page(({ order }) => (
    <Page
      parents={[{ label: "Orders", to: "/orders" }]}
      title={`#${order.number}`}
    >
      <OrderView initial={order} key={order.id} />
    </Page>
  ));
