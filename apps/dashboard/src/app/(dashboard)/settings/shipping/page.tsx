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
      const [stores, discounts] = await Promise.all([
        api.stores.get.live({ headers: { cookie } }),
        api.discounts.get.live({
          headers: { cookie },
          query: LIVE_FREE_SHIPPING,
        }),
      ]);
      if (stores.error) {
        throw stores.error;
      }
      if (discounts.error) {
        throw discounts.error;
      }
      return { discounts: discounts.data, stores: stores.data };
    })();
    return defer({ rates });
  })
  .head(() => ({ meta: [{ title: "Shipping — Rechop" }] }))
  .page(({ rates }) => (
    <Page parents={[{ label: "Settings", to: "/settings" }]} title="Shipping">
      <Await fallback={<ListSkeleton />} resolve={rates}>
        {() => <ShippingRates />}
      </Await>
    </Page>
  ));
