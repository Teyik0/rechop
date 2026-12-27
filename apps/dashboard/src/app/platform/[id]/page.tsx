import { defineRoute, notFound } from "@teyik0/furin";
import { t } from "elysia";

import { api } from "../../../lib/api";
import { AssistantToday, Payments } from "../components/merchant-facts";
import { MerchantHeader, StripeNotice } from "../components/merchant-header";
import { MerchantSetup } from "../components/merchant-setup";
import { MerchantStores } from "../components/merchant-stores";
import { MerchantTeam } from "../components/merchant-team";
import { PlatformPage } from "../components/platform-page";

export const route = defineRoute("/platform/$id/")
  .config({ mode: "ssr", params: t.Object({ id: t.String() }) })
  .loader(async ({ headers: { cookie }, params }) => {
    const { data: sheet, error } = await api.platform
      .merchants({ id: params.id })
      .get({ headers: { cookie } });
    if (error) {
      if (error.status === 404) {
        notFound();
      }
      throw error;
    }
    return { sheet };
  })
  .head(({ sheet: { merchant } }) => ({
    meta: [{ title: `${merchant.name} — Rechop Platform` }],
  }))
  .page(({ sheet }) => {
    const { assistant, merchant, stores, stripeUrl } = sheet;
    return (
      <PlatformPage section="Merchants" sheet>
        <MerchantHeader merchant={merchant} stripeUrl={stripeUrl} />
        <StripeNotice merchant={merchant} />
        <div className="grid items-start gap-5 @4xl/main:grid-cols-[minmax(0,1fr)_22rem]">
          <div className="grid min-w-0 gap-5">
            <MerchantSetup missing={merchant.missing} />
            <MerchantStores stores={stores} />
          </div>
          <div className="grid min-w-0 gap-5">
            <Payments merchant={merchant} />
            <MerchantTeam sheet={sheet} />
            <AssistantToday {...assistant} />
          </div>
        </div>
      </PlatformPage>
    );
  });
