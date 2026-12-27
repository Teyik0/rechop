import { defineRoute } from "@teyik0/furin";

import { Page } from "../../../../components/page";
import { m } from "../../../../paraglide/messages";
import { DiscountEditor } from "../components/discount-editor";

export const route = defineRoute("/(dashboard)/discounts/new/")
  .config({ mode: "ssr" })
  .head(() => ({ meta: [{ title: `${m.discounts_new()} — Rechop` }] }))
  .page(() => (
    <Page
      parents={[{ label: m.common_nav_discounts(), to: "/discounts" }]}
      title={m.discounts_new()}
    >
      <DiscountEditor />
    </Page>
  ));
