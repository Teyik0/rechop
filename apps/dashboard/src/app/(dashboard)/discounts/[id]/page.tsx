import { defineRoute, notFound } from "@teyik0/furin";
import { t } from "elysia";

import { Page } from "../../../../components/page";
import { api } from "../../../../lib/api";
import { DiscountEditor } from "../components/discount-editor";

export const route = defineRoute("/(dashboard)/discounts/$id/")
  .config({ mode: "ssr", params: t.Object({ id: t.String() }) })
  .loader(async ({ headers: { cookie }, params }) => {
    const { data, error } = await api.discounts(params).get({
      headers: { cookie },
    });
    if (error) {
      if (error.status === 404 || error.status === 422) {
        notFound();
      }
      throw error;
    }
    return { discount: data };
  })
  .head(({ discount }) => ({
    meta: [{ title: `${discount.name} — Spice World` }],
  }))
  .page(({ discount }) => (
    <Page
      parents={[{ label: "Discounts", to: "/discounts" }]}
      title={discount.name}
    >
      <DiscountEditor discount={discount} key={discount.id} />
    </Page>
  ));
