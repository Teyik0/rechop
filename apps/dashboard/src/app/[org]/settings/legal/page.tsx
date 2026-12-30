import { Await, defer, defineRoute } from "@teyik0/furin";
import { t } from "elysia";

import { Page } from "../../../../components/page";
import { EditorSkeleton } from "../../../../components/skeletons";
import { api } from "../../../../lib/api";
import { organizationSlug } from "../../../../lib/organization";
import { m } from "../../../../paraglide/messages";
import { SellerForm } from "./components/seller-form";
import { TextsCard } from "./components/texts-card";

export const route = defineRoute("/$org/settings/legal/")
  .config({ mode: "ssr", params: t.Object({ org: organizationSlug }) })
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
      <Await fallback={<EditorSkeleton />} resolve={legal}>
        {({ canManage, seller, texts }) => (
          <div className="mx-auto grid w-full max-w-6xl items-start gap-6 pb-20 @3xl/main:grid-cols-[minmax(0,1fr)_20rem]">
            <SellerForm
              canManage={canManage}
              key={`${organization.id}:${seller?.version ?? 0}`}
              seller={seller}
            />
            <aside className="@3xl/main:sticky @3xl/main:top-16">
              <TextsCard {...texts} identityAt={seller?.createdAt} />
            </aside>
          </div>
        )}
      </Await>
    </Page>
  ));
