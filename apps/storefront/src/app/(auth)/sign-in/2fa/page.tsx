import { TwoFactorForm } from "@spice-world/ui/components/two-factor-form";
import { defineRoute, useLocale } from "@teyik0/furin";
import { useNavigate } from "@teyik0/furin/link";

import { authLink, AuthPanel } from "../../../../components/auth-panel";
import { authClient } from "../../../../lib/auth";
import { finishSignIn, useSearch } from "../../../../lib/sign-in";
import { m } from "../../../../paraglide/messages";
import { getLocale } from "../../../../paraglide/runtime";

export const route = defineRoute("/(auth)/sign-in/2fa/")
  .config({ mode: "isr", revalidate: 3600 })
  .head(() => ({
    meta: [
      { title: m.auth_2fa_meta_title() },
      { name: "description", content: m.auth_2fa_meta_description() },
    ],
  }))
  .page(() => <TwoFactor />);

function TwoFactor() {
  const locale = useLocale();
  const navigate = useNavigate();
  const search = useSearch();
  return (
    <AuthPanel>
      <header>
        <h2>{m.auth_2fa_title()}</h2>
        <p>{m.auth_2fa_text()}</p>
      </header>
      <TwoFactorForm
        locale={getLocale()}
        verifyBackupCode={async ({ code, trustDevice }) => {
          const { data, error } = await authClient.twoFactor.verifyBackupCode({
            code,
            trustDevice,
          });
          if (error) {
            return error.message;
          }
          await finishSignIn(navigate, data);
        }}
        verifyTotp={async ({ code, trustDevice }) => {
          const { data, error } = await authClient.twoFactor.verifyTotp({
            code,
            trustDevice,
          });
          if (error) {
            return error.message;
          }
          await finishSignIn(navigate, data);
        }}
      />
      <a className={authLink} href={`/${locale}/sign-in${search}`}>
        {m.auth_back_to_sign_in()}
      </a>
    </AuthPanel>
  );
}
