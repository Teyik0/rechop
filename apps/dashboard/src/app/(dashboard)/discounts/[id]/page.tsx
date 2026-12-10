import { defineRoute, notFound } from "@teyik0/furin";
import { t } from "elysia";

import { Page } from "../../../../components/page";
import { api } from "../../../../lib/api";
import { DiscountEditor } from "../components/discount-editor";

export const route = defineRoute("/(dashboard)/discounts/$id/")
  .config({ mode: "ssr", params: t.Object({ id: t.String() }) })
  .loader(async ({ headers: { cookie }, locale, params }) => {
    const [{ data, error }, shown] = await Promise.all([
      api.discounts(params).get({ headers: { cookie } }),
      locale,
    ]);
    if (error) {
      if (error.status === 404 || error.status === 422) {
        notFound();
      }
      throw error;
    }
    return { discount: data, name: data.name[shown] ?? "" };
  })
  .head(({ name }) => ({
    meta: [{ title: `${name} — Spice World` }],
  }))
  .page(({ discount, name }) => (
    <Page parents={[{ label: "Discounts", to: "/discounts" }]} title={name}>
      <DiscountEditor discount={discount} key={discount.id} />
    </Page>
  ));
