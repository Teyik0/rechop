import { sellerEmail } from "@rechop/server/modules/legal/helpers/email";
import { Await, defer, defineRoute } from "@teyik0/furin";

import { Page } from "../../../../components/page";
import { ListSkeleton } from "../../../../components/skeletons";
import { api } from "../../../../lib/api";
import { ShippingRates } from "./components/shipping-rates";
import { LIVE_FREE_SHIPPING } from "./constants";

export const route = defineRoute("/(dashboard)/settings/shipping/")
  .config({ mode: "ssr" })
  .loader(({ headers: { cookie } }) => {
    const rates = (async () => {
      const [stores, discounts, seller, locations, carrier, team] =
        await Promise.all([
          api.stores.get.live({ headers: { cookie } }),
          api.discounts.get.live({
            headers: { cookie },
            query: LIVE_FREE_SHIPPING,
          }),
          api.seller.get({ headers: { cookie } }),
          api.locations.get.live({ headers: { cookie } }),
          api["carrier-account"].get({ headers: { cookie } }),
          api.organization.team.get({ headers: { cookie } }),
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
      if (carrier.error && carrier.error.status !== 404) {
        throw carrier.error;
      }
      if (team.error) {
        throw team.error;
      }
      return {
        account: carrier.data ?? null,
        canManage: team.data.me.role === "owner",
        locations: locations.data,
        businessEmail: sellerEmail(seller.data),
        discounts: discounts.data,
        stores: stores.data,
        vatExempt: seller.data?.vatExempt ?? true,
      };
    })();
    return defer({ rates });
  })
  .head(() => ({ meta: [{ title: "Shipping — Rechop" }] }))
  .page(({ rates }) => (
    <Page parents={[{ label: "Settings", to: "/settings" }]} title="Shipping">
      <Await fallback={<ListSkeleton />} resolve={rates}>
        {({ account, businessEmail, canManage, vatExempt }) => (
          <ShippingRates
            account={account}
            businessEmail={businessEmail}
            canManage={canManage}
            vatExempt={vatExempt}
          />
        )}
      </Await>
    </Page>
  ));
