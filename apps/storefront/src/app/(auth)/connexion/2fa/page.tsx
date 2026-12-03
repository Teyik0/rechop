import { TwoFactorForm } from "@spice-world/ui/components/two-factor-form";
import { defineRoute } from "@teyik0/furin";
import { Link, useNavigate } from "@teyik0/furin/link";

import { AuthPanel } from "../../../../components/auth-panel";
import { authClient } from "../../../../lib/api";
import { RETRY } from "../../../../lib/sign-in";

export const route = defineRoute("/(auth)/connexion/2fa/")
  .config({ mode: "ssg" })
  .head(() => ({
    meta: [{ title: "Double authentification — Spice World" }],
  }))
  .page(() => <TwoFactor />);

function TwoFactor() {
  const navigate = useNavigate();
  return (
    <AuthPanel>
      <header>
        <h2>Double authentification</h2>
        <p>
          Saisissez le code de votre application d’authentification, ou l’un de
          vos codes de secours.
        </p>
      </header>
      <TwoFactorForm
        locale="fr"
        verifyBackupCode={async ({ code, trustDevice }) => {
          const { error } = await authClient.twoFactor.verifyBackupCode({
            code,
            trustDevice,
          });
          if (error) {
            return error.message ?? RETRY;
          }
          await navigate({ to: "/compte" });
        }}
        verifyTotp={async ({ code, trustDevice }) => {
          const { error } = await authClient.twoFactor.verifyTotp({
            code,
            trustDevice,
          });
          if (error) {
            return error.message ?? RETRY;
          }
          await navigate({ to: "/compte" });
        }}
      />
      <Link className="auth-link" to="/connexion">
        Retour à la connexion
      </Link>
    </AuthPanel>
  );
}
