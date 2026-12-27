import { TwoFactorForm } from "@rechop/ui/components/two-factor-form";
import { defineRoute } from "@teyik0/furin";
import { Link, useRouter } from "@teyik0/furin/link";

import { AuthHeading } from "../../../components/auth-heading";
import { useAgentLink } from "../../../lib/agent-request";
import { authClient } from "../../../lib/api";
import { finishSignIn } from "../../../lib/sign-in";
import { m } from "../../../paraglide/messages";
import { getLocale } from "../../../paraglide/runtime";

export const route = defineRoute("/(login)/two-factor/")
  .config({ mode: "ssg" })
  .head(() => ({
    meta: [{ title: `${m.auth_two_factor_title()} — Rechop` }],
  }))
  .page(() => <TwoFactor />);

function TwoFactor() {
  const router = useRouter();
  const agentLink = useAgentLink();

  return (
    <>
      <AuthHeading title={m.auth_two_factor_heading()}>
        {m.auth_two_factor_intro()}
      </AuthHeading>
      <TwoFactorForm
        locale={getLocale()}
        verifyBackupCode={async ({ code, trustDevice }) => {
          const { data, error } = await authClient.twoFactor.verifyBackupCode({
            code,
            trustDevice,
          });
          if (error) {
            return error.message ?? m.auth_code_invalid();
          }
          return await finishSignIn(router.navigate, data);
        }}
        verifyTotp={async ({ code, trustDevice }) => {
          const { data, error } = await authClient.twoFactor.verifyTotp({
            code,
            trustDevice,
          });
          if (error) {
            return error.message ?? m.auth_code_invalid();
          }
          return await finishSignIn(router.navigate, data);
        }}
      />
      <Link
        className="text-muted-foreground hover:text-foreground text-sm underline-offset-4 hover:underline"
        to={agentLink("/signin")}
      >
        {m.auth_back_to_sign_in()}
      </Link>
    </>
  );
}
