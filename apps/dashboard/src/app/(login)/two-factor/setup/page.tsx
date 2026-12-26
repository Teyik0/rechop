import { defineRoute } from "@teyik0/furin";

import { TwoFactorCard } from "../../../(dashboard)/account/components/two-factor-card";
import { AuthHeading } from "../../../../components/auth-heading";
import { ContinueToAgent } from "../../../../components/continue-to-agent";
import { Toaster } from "../../../../components/toaster";
import { agentRequestIn } from "../../../../lib/agent-request";
import { authClient } from "../../../../lib/api";
import { isPlatformAdmin } from "../../../../lib/platform";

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
      throw redirect(`/signin${agent}`);
    }
    if (
      !agent &&
      (session.user.twoFactorEnabled || !isPlatformAdmin(session.user))
    ) {
      throw redirect("/platform");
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
    meta: [{ title: "Set Up Two-Factor Authentication — Rechop" }],
  }))
  .page(({ agent, enabled, hasPassword }) => {
    if (enabled) {
      return <ContinueToAgent waiting="Two-factor is on" />;
    }
    return (
      <>
        <AuthHeading title="Protect your account">
          {agent
            ? "Your assistant connects once two-factor authentication is on."
            : "The platform opens once two-factor authentication is on."}
        </AuthHeading>
        <TwoFactorCard enabled={false} hasPassword={hasPassword} />
        <Toaster />
      </>
    );
  });
