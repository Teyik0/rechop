import { defineRoute } from "@teyik0/furin";

import { Page } from "../../../components/page";
import { authClient } from "../../../lib/api";
import { PasskeysCard } from "./components/passkeys-card";
import { TwoFactorCard } from "./components/two-factor-card";

export const route = defineRoute("/(dashboard)/security/")
  .config({ mode: "ssr" })
  .loader(async ({ headers: { cookie } }) => {
    const fetchOptions = { headers: { cookie: cookie ?? "" } };
    const [accounts, passkeys] = await Promise.all([
      authClient.listAccounts({ fetchOptions }),
      authClient.passkey.listUserPasskeys({ fetchOptions }),
    ]);
    if (accounts.error) {
      throw new Error(accounts.error.message);
    }
    if (passkeys.error) {
      throw new Error(passkeys.error.message);
    }
    return {
      hasPassword: accounts.data.some(
        ({ providerId }) => providerId === "credential",
      ),
      passkeys: passkeys.data,
    };
  })
  .head(() => ({ meta: [{ title: "Security — Spice World" }] }))
  .page(({ hasPassword, passkeys, user }) => (
    <Page title="Security">
      <div className="grid max-w-3xl gap-6">
        <TwoFactorCard
          enabled={Boolean(user.twoFactorEnabled)}
          hasPassword={hasPassword}
        />
        <PasskeysCard passkeys={passkeys} />
      </div>
    </Page>
  ));
