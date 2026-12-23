import { Await, defer, defineRoute } from "@teyik0/furin";

import { Page } from "../../../../components/page";
import { ListSkeleton } from "../../../../components/skeletons";
import { api } from "../../../../lib/api";
import { SellerCard } from "./components/seller-card";

export const route = defineRoute("/(dashboard)/settings/legal/")
  .config({ mode: "ssr" })
  .loader(({ headers: { cookie } }) => {
    const legal = (async () => {
      const [seller, team] = await Promise.all([
        api.seller.get({ headers: { cookie } }),
        api.organization.team.get({ headers: { cookie } }),
      ]);
      if (seller.error && seller.error.status !== 404) {
        throw seller.error;
      }
      if (team.error) {
        throw team.error;
      }
      return {
        canManage: team.data.me.role === "owner",
        seller: seller.data ?? null,
      };
    })();
    return defer({ legal });
  })
  .head(() => ({ meta: [{ title: "Legal — Rechop" }] }))
  .page(({ legal }) => (
    <Page parents={[{ label: "Settings", to: "/settings" }]} title="Legal">
      <div className="max-w-3xl">
        <Await fallback={<ListSkeleton />} resolve={legal}>
          {({ canManage, seller }) => (
            <SellerCard
              canManage={canManage}
              key={seller?.version ?? 0}
              seller={seller}
            />
          )}
        </Await>
      </div>
    </Page>
  ));
