import { defineRoute } from "@teyik0/furin";

import { Page } from "../../../../components/page";
import { DiscountEditor } from "../components/discount-editor";

export const route = defineRoute("/(dashboard)/discounts/new/")
  .config({ mode: "ssr" })
  .head(() => ({ meta: [{ title: "New Discount — Spice World" }] }))
  .page(() => (
    <Page
      parents={[{ label: "Discounts", to: "/discounts" }]}
      title="New Discount"
    >
      <DiscountEditor />
    </Page>
  ));
