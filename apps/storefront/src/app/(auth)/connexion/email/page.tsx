import { EmailSignInForm } from "@spice-world/ui/components/email-sign-in-form";
import { defineRoute } from "@teyik0/furin";
import { useNavigate } from "@teyik0/furin/link";

import { authLink, AuthPanel } from "../../../../components/auth-panel";
import { authClient } from "../../../../lib/auth";
import {
  afterSignInURL,
  finishSignIn,
  useSearch,
} from "../../../../lib/sign-in";

export const route = defineRoute("/(auth)/connexion/email/")
  .config({ mode: "isr", revalidate: 3600 })
  .head(() => ({
    meta: [
      { title: "Connexion par e-mail — Spice World" },
      {
        name: "description",
        content: "Recevez un lien de connexion à Spice World par e-mail.",
      },
    ],
  }))
  .page(() => <EmailSignIn />);

function EmailSignIn() {
  const navigate = useNavigate();
  const search = useSearch();
  return (
    <AuthPanel>
      <header>
        <h2>Connexion par e-mail</h2>
        <p>Recevez un code ou un lien de connexion, sans mot de passe.</p>
      </header>
      <EmailSignInForm
        locale="fr"
        send={async ({ email, method }) => {
          const { error } =
            method === "code"
              ? await authClient.emailOtp.sendVerificationOtp({
                  email,
                  type: "sign-in",
                })
              : await authClient.signIn.magicLink({
                  email,
                  callbackURL: afterSignInURL(),
                  errorCallbackURL: `${window.location.origin}/connexion${window.location.search}`,
                });
          return error?.code === "TWO_FACTOR_REQUIRED"
            ? TWO_FACTOR_REQUIRED
            : error?.message;
        }}
        verify={async ({ email, code }) => {
          const { data, error } = await authClient.signIn.emailOtp({
            email,
            otp: code,
          });
          if (error) {
            return error.code === "TWO_FACTOR_REQUIRED"
              ? TWO_FACTOR_REQUIRED
              : error.message;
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

const TWO_FACTOR_REQUIRED =
  "Ce compte est protégé par la double authentification. Connectez-vous avec votre mot de passe.";
