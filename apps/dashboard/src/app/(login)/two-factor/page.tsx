import { TwoFactorForm } from "@spice-world/ui/components/two-factor-form";
import { defineRoute } from "@teyik0/furin";
import { Link, useNavigate } from "@teyik0/furin/link";

import { AuthHeading } from "../../../components/auth-heading";
import { authClient } from "../../../lib/api";
import { requireAdmin } from "../../../lib/require-admin";

export const route = defineRoute("/(login)/two-factor/")
  .config({ mode: "ssg" })
  .head(() => ({
    meta: [{ title: "Two-Factor Authentication — Spice World" }],
  }))
  .page(() => <TwoFactor />);

function TwoFactor() {
  const navigate = useNavigate();
  return (
    <>
      <AuthHeading title="Two-factor authentication">
        Enter the code from your authenticator app, or one of your backup codes,
        to finish signing in.
      </AuthHeading>
      <TwoFactorForm
        verifyBackupCode={async ({ code, trustDevice }) => {
          const { error } = await authClient.twoFactor.verifyBackupCode({
            code,
            trustDevice,
          });
          if (error) {
            return error.message ?? "This code is invalid. Try again.";
          }
          const denied = await requireAdmin();
          if (denied) {
            return denied;
          }
          await navigate({ to: "/" });
        }}
        verifyTotp={async ({ code, trustDevice }) => {
          const { error } = await authClient.twoFactor.verifyTotp({
            code,
            trustDevice,
          });
          if (error) {
            return error.message ?? "This code is invalid. Try again.";
          }
          const denied = await requireAdmin();
          if (denied) {
            return denied;
          }
          await navigate({ to: "/" });
        }}
      />
      <Link
        className="text-muted-foreground hover:text-foreground text-sm underline-offset-4 hover:underline"
        to="/signin"
      >
        Back to Sign In
      </Link>
    </>
  );
}
