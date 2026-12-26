import { TwoFactorForm } from "@rechop/ui/components/two-factor-form";
import { defineRoute } from "@teyik0/furin";
import { Link, useRouter } from "@teyik0/furin/link";

import { AuthHeading } from "../../../components/auth-heading";
import { useAgentLink } from "../../../lib/agent-request";
import { authClient } from "../../../lib/api";
import { finishSignIn } from "../../../lib/sign-in";

export const route = defineRoute("/(login)/two-factor/")
  .config({ mode: "ssg" })
  .head(() => ({
    meta: [{ title: "Two-Factor Authentication — Rechop" }],
  }))
  .page(() => <TwoFactor />);

function TwoFactor() {
  const router = useRouter();
  const agentLink = useAgentLink();

  return (
    <>
      <AuthHeading title="Two-factor authentication">
        Enter the code from your authenticator app, or one of your backup codes,
        to finish signing in.
      </AuthHeading>
      <TwoFactorForm
        verifyBackupCode={async ({ code, trustDevice }) => {
          const { data, error } = await authClient.twoFactor.verifyBackupCode({
            code,
            trustDevice,
          });
          if (error) {
            return error.message ?? "This code is invalid. Try again.";
          }
          return await finishSignIn(router.navigate, data);
        }}
        verifyTotp={async ({ code, trustDevice }) => {
          const { data, error } = await authClient.twoFactor.verifyTotp({
            code,
            trustDevice,
          });
          if (error) {
            return error.message ?? "This code is invalid. Try again.";
          }
          return await finishSignIn(router.navigate, data);
        }}
      />
      <Link
        className="text-muted-foreground hover:text-foreground text-sm underline-offset-4 hover:underline"
        to={agentLink("/signin")}
      >
        Back to Sign In
      </Link>
    </>
  );
}
