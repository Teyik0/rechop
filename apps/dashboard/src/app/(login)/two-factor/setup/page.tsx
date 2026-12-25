import { defineRoute } from "@teyik0/furin";

import { TwoFactorCard } from "../../../(dashboard)/account/components/two-factor-card";
import { AuthHeading } from "../../../../components/auth-heading";
import { Toaster } from "../../../../components/toaster";
import { authClient } from "../../../../lib/api";
import { isPlatformAdmin } from "../../../../lib/platform";

export const route = defineRoute("/(login)/two-factor/setup/")
  .config({ mode: "ssr" })
  .loader(async ({ headers, redirect }) => {
    const fetchOptions = { headers: { cookie: headers.cookie ?? "" } };
    const [{ data: session }, { data: accounts }] = await Promise.all([
      authClient.getSession({
        query: { disableCookieCache: true },
        fetchOptions,
      }),
      authClient.listAccounts({ fetchOptions }),
    ]);
    if (!(session && accounts)) {
      throw redirect("/signin");
    }
    if (session.user.twoFactorEnabled || !isPlatformAdmin(session.user)) {
      throw redirect("/platform");
    }
    return {
      hasPassword: accounts.some(
        ({ providerId }) => providerId === "credential",
      ),
    };
  })
  .head(() => ({
    meta: [{ title: "Set Up Two-Factor Authentication — Rechop" }],
  }))
  .page(({ hasPassword }) => (
    <>
      <AuthHeading title="Protect your account">
        The platform opens once two-factor authentication is on.
      </AuthHeading>
      <TwoFactorCard enabled={false} hasPassword={hasPassword} />
      <Toaster />
    </>
  ));
