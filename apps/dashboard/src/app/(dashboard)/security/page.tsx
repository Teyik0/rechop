import { defineRoute } from "@teyik0/furin";
import { ShieldAlertIcon } from "lucide-react";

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
        {twoFactorEnabled ? null : (
          <p
            className="border-warning/30 bg-warning/5 flex items-start gap-3 rounded-xl border p-3.5 text-sm"
            role="status"
          >
            <ShieldAlertIcon className="text-warning mt-0.5 size-4 shrink-0" />
            Two-factor authentication is required for admins. Set it up to
            access the back office.
          </p>
        )}
        <TwoFactorCard enabled={twoFactorEnabled} hasPassword={hasPassword} />
        <PasskeysCard passkeys={passkeys} />
      </div>
    </Page>
  ));
