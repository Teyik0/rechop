import { defineRoute } from "@teyik0/furin";

import { TwoFactorCard } from "../../../(dashboard)/account/components/two-factor-card";
import { AuthHeading } from "../../../../components/auth-heading";
import { ContinueToAgent } from "../../../../components/continue-to-agent";
import { Toaster } from "../../../../components/toaster";
import { agentRequestIn } from "../../../../lib/agent-request";
import { authClient } from "../../../../lib/api";
import { localized } from "../../../../lib/links";
import { isPlatformAdmin } from "../../../../lib/platform";
import { m } from "../../../../paraglide/messages";

export const route = defineRoute("/(login)/two-factor/setup/")
  .config({ mode: "ssr" })
  .loader(async ({ headers, redirect, request }) => {
    const agent = agentRequestIn(new URL(request.url).search);
    const fetchOptions = { headers: { cookie: headers.cookie ?? "" } };
    const [{ data: session }, { data: accounts }] = await Promise.all([
      authClient.getSession({
        query: { disableCookieCache: true },
        fetchOptions,
      }),
      authClient.listAccounts({ fetchOptions }),
    ]);
    if (!(session && accounts)) {
      throw redirect(localized(`/signin${agent}`));
    }
    if (
      !agent &&
      (session.user.twoFactorEnabled || !isPlatformAdmin(session.user))
    ) {
      throw redirect(localized("/platform"));
    }
    return {
      agent: Boolean(agent),
      enabled: session.user.twoFactorEnabled === true,
      hasPassword: accounts.some(
        ({ providerId }) => providerId === "credential",
      ),
    };
  })
  .head(() => ({
    meta: [{ title: `${m.auth_setup_title()} — Rechop` }],
  }))
  .page(({ agent, enabled, hasPassword }) => {
    if (enabled) {
      return <ContinueToAgent waiting={m.auth_setup_done()} />;
    }
    return (
      <>
        <AuthHeading title={m.auth_setup_heading()}>
          {agent ? m.auth_setup_agent() : m.auth_setup_platform()}
        </AuthHeading>
        <TwoFactorCard enabled={false} hasPassword={hasPassword} />
        <Toaster />
      </>
    );
  });
