import { Await, defer, defineRoute } from "@teyik0/furin";

import { Page } from "../../../../components/page";
import { ListSkeleton } from "../../../../components/skeletons";
import { api } from "../../../../lib/api";
import { SellerCard } from "./components/seller-card";
import { TextsCard } from "./components/texts-card";

export const route = defineRoute("/(dashboard)/settings/legal/")
  .config({ mode: "ssr" })
  .loader(({ headers: { cookie } }) => {
    const legal = (async () => {
      const [seller, texts, team] = await Promise.all([
        api.seller.get({ headers: { cookie } }),
        api["legal-texts"].get({ headers: { cookie } }),
        api.organization.team.get({ headers: { cookie } }),
      ]);
      if (seller.error && seller.error.status !== 404) {
        throw seller.error;
      }
      if (texts.error) {
        throw texts.error;
      }
      if (team.error) {
        throw team.error;
      }
      return {
        canManage: team.data.me.role === "owner",
        seller: seller.data ?? null,
        texts: texts.data,
      };
    })();
    return defer({ legal });
  })
  .head(() => ({ meta: [{ title: "Legal — Rechop" }] }))
  .page(({ legal, organization }) => (
    <Page parents={[{ label: "Settings", to: "/settings" }]} title="Legal">
      <div className="grid max-w-3xl gap-4">
        <Await fallback={<ListSkeleton />} resolve={legal}>
          {({ canManage, seller, texts }) => (
            <>
              <SellerCard
                canManage={canManage}
                key={`${organization.id}:${seller?.version ?? 0}`}
                seller={seller}
              />
              <TextsCard {...texts} identityAt={seller?.createdAt} />
            </>
          )}
        </Await>
      </div>
    </Page>
  ));
