import { Await, defer, defineRoute } from "@teyik0/furin";
import { t } from "elysia";

import { Page } from "../../../../components/page";
import { ListSkeleton } from "../../../../components/skeletons";
import { api } from "../../../../lib/api";
import { m } from "../../../../paraglide/messages";
import { ApiKeysCard } from "./components/api-keys-card";
import { ConnectedSitesCard } from "./components/connected-sites-card";
import { InvitationsCard } from "./components/invitations-card";
import { MembersCard } from "./components/members-card";

export const route = defineRoute("/$org/settings/team/")
  .config({ mode: "ssr", params: t.Object({ org: t.String() }) })
  .loader(({ headers: { cookie } }) => {
    const team = (async () => {
      const { data, error } = await api.organization.team.get({
        headers: { cookie },
      });
      if (error) {
        throw error;
      }
      return data;
    })();
    return defer({ team });
  })
  .head(() => ({ meta: [{ title: `${m.common_nav_team()} — Rechop` }] }))
  .page(({ organization, team }) => (
    <Page
      parents={[{ label: m.common_nav_settings(), to: "/settings" }]}
      title={m.common_nav_team()}
    >
      <Await fallback={<ListSkeleton />} resolve={team}>
        {({ apiKeys, connectedSites, invitations, me, members }) => (
          <div className="grid max-w-4xl gap-4">
            <MembersCard
              apiKeys={apiKeys}
              me={me}
              members={members}
              organization={organization}
            />
            {me.role === "owner" ? (
              <InvitationsCard
                invitations={invitations}
                organizationId={organization.id}
              />
            ) : null}
            <ApiKeysCard
              apiKeys={apiKeys}
              canManage={me.role === "owner"}
              key={organization.id}
              organizationName={organization.name}
            />
            <ConnectedSitesCard
              canManage={me.role === "owner"}
              key={`sites-${organization.id}`}
              organizationName={organization.name}
              sites={connectedSites}
            />
          </div>
        )}
      </Await>
    </Page>
  ));
