import { Await, defer, defineRoute } from "@teyik0/furin";
import { t } from "elysia";

import { Page } from "../../../../../components/page";
import { ListSkeleton } from "../../../../../components/skeletons";
import { api } from "../../../../../lib/api";
import { m } from "../../../../../paraglide/messages";
import { SellerCard } from "./components/seller-card";
import { TextsCard } from "./components/texts-card";

export const route = defineRoute("/o/$org/settings/legal/")
  .config({ mode: "ssr", params: t.Object({ org: t.String() }) })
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
  .head(() => ({ meta: [{ title: `${m.common_nav_legal()} — Rechop` }] }))
  .page(({ legal, organization }) => (
    <Page
      parents={[{ label: m.common_nav_settings(), to: "/settings" }]}
      title={m.common_nav_legal()}
    >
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
