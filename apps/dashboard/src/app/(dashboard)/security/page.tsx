import { defineRoute } from "@teyik0/furin";

import { Page } from "../../../components/page";
import { authClient } from "../../../lib/api";
import { PasskeysCard } from "./components/passkeys-card";
import { TwoFactorCard } from "./components/two-factor-card";

export const route = defineRoute("/(dashboard)/security/")
  .config({ mode: "ssr" })
  .loader(async ({ headers: { cookie } }) => {
    const fetchOptions = { headers: { cookie: cookie ?? "" } };
    const [session, accounts, passkeys] = await Promise.all([
      authClient.getSession({
        query: { disableCookieCache: true },
        fetchOptions,
      }),
      authClient.listAccounts({ fetchOptions }),
      authClient.passkey.listUserPasskeys({ fetchOptions }),
    ]);
    if (session.error) {
      throw new Error(session.error.message);
    }
    if (accounts.error) {
      throw new Error(accounts.error.message);
    }
    if (passkeys.error) {
      throw new Error(passkeys.error.message);
    }
    return {
      twoFactorEnabled: Boolean(session.data?.user.twoFactorEnabled),
      hasPassword: accounts.data.some(
        ({ providerId }) => providerId === "credential",
      ),
      passkeys: passkeys.data,
    };
  })
  .head(() => ({ meta: [{ title: "Security — Spice World" }] }))
  .page(({ hasPassword, passkeys, twoFactorEnabled }) => (
    <Page title="Security">
      <div className="grid max-w-3xl gap-6">
        <TwoFactorCard enabled={twoFactorEnabled} hasPassword={hasPassword} />
        <PasskeysCard passkeys={passkeys} />
      </div>
    </Page>
  ));
