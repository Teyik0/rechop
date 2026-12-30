import { sellerEmail } from "@rechop/server/modules/legal/helpers/email";
import { Await, defer, defineRoute } from "@teyik0/furin";
import { t } from "elysia";

import { Page } from "../../../../components/page";
import { ListSkeleton } from "../../../../components/skeletons";
import { api } from "../../../../lib/api";
import { organizationSlug } from "../../../../lib/organization";
import { m } from "../../../../paraglide/messages";
import { ShippingRates } from "./components/shipping-rates";
import { LIVE_FREE_SHIPPING } from "./constants";

export const route = defineRoute("/$org/settings/shipping/")
  .config({ mode: "ssr", params: t.Object({ org: organizationSlug }) })
  .loader(({ headers: { cookie } }) => {
    const rates = (async () => {
      const [stores, discounts, seller, locations] = await Promise.all([
        api.stores.get.live({ headers: { cookie } }),
        api.discounts.get.live({
          headers: { cookie },
          query: LIVE_FREE_SHIPPING,
        }),
        api.seller.get({ headers: { cookie } }),
        api.locations.get.live({ headers: { cookie } }),
      ]);
      if (stores.error) {
        throw stores.error;
      }
      if (discounts.error) {
        throw discounts.error;
      }
      if (seller.error && seller.error.status !== 404) {
        throw seller.error;
      }
      if (locations.error) {
        throw locations.error;
      }
      return {
        locations: locations.data,
        businessEmail: sellerEmail(seller.data),
        discounts: discounts.data,
        stores: stores.data,
        vatExempt: seller.data?.vatExempt ?? true,
      };
    })();
    return defer({ rates });
  })
  .head(() => ({ meta: [{ title: `${m.common_nav_shipping()} — Rechop` }] }))
  .page(({ rates }) => (
    <Page
      parents={[{ label: m.common_nav_settings(), to: "/settings" }]}
      title={m.common_nav_shipping()}
    >
      <Await fallback={<ListSkeleton />} resolve={rates}>
        {({ businessEmail, vatExempt }) => (
          <ShippingRates businessEmail={businessEmail} vatExempt={vatExempt} />
        )}
      </Await>
    </Page>
  ));
