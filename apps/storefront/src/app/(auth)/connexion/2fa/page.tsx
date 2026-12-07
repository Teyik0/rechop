import { TwoFactorForm } from "@spice-world/ui/components/two-factor-form";
import { defineRoute } from "@teyik0/furin";
import { useNavigate } from "@teyik0/furin/link";

import { authLink, AuthPanel } from "../../../../components/auth-panel";
import { authClient } from "../../../../lib/auth";
import { finishSignIn, useSearch } from "../../../../lib/sign-in";

export const route = defineRoute("/(auth)/connexion/2fa/")
  .config({ mode: "isr", revalidate: 3600 })
  .head(() => ({
    meta: [
      { title: "Double authentification — Spice World" },
      {
        name: "description",
        content:
          "Confirmez votre connexion à Spice World avec votre second facteur.",
      },
    ],
  }))
  .page(() => <TwoFactor />);

function TwoFactor() {
  const navigate = useNavigate();
  const search = useSearch();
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
      <a className={authLink} href={`/connexion${search}`}>
        Retour à la connexion
      </a>
    </AuthPanel>
  );
}
