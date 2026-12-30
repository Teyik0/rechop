import { defineRoute } from "@teyik0/furin";
import { t } from "elysia";

import { Page } from "../../../../components/page";
import { organizationSlug } from "../../../../lib/organization";
import { m } from "../../../../paraglide/messages";
import { DiscountEditor } from "../components/discount-editor";

export const route = defineRoute("/$org/discounts/new/")
  .config({ mode: "ssr", params: t.Object({ org: organizationSlug }) })
  .head(() => ({ meta: [{ title: `${m.discounts_new()} — Rechop` }] }))
  .page(() => (
    <Page
      parents={[{ label: m.common_nav_discounts(), to: "/discounts" }]}
      title={m.discounts_new()}
    >
      <DiscountEditor />
    </Page>
  ));
