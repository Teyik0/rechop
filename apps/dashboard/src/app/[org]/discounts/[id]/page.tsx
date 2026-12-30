import { defineRoute, notFound } from "@teyik0/furin";
import { t } from "elysia";

import { Page } from "../../../../components/page";
import { api } from "../../../../lib/api";
import { organizationSlug } from "../../../../lib/organization";
import { m } from "../../../../paraglide/messages";
import { DiscountEditor } from "../components/discount-editor";

export const route = defineRoute("/$org/discounts/$id/")
  .config({
    mode: "ssr",
    params: t.Object({ org: organizationSlug, id: t.String() }),
  })
  .loader(async ({ catalogLocale, headers: { cookie }, params }) => {
    const [{ data, error }, shown] = await Promise.all([
      api.discounts({ id: params.id }).get({ headers: { cookie } }),
      catalogLocale,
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
    meta: [{ title: `${name} — Rechop` }],
  }))
  .page(({ discount, name }) => (
    <Page
      parents={[{ label: m.common_nav_discounts(), to: "/discounts" }]}
      title={name}
    >
      <DiscountEditor discount={discount} key={discount.id} />
    </Page>
  ));
