import { EmailSignInForm } from "@spice-world/ui/components/email-sign-in-form";
import { defineRoute } from "@teyik0/furin";
import { Link, useNavigate } from "@teyik0/furin/link";

import { authLink, AuthPanel } from "../../../../components/auth-panel";
import { authClient } from "../../../../lib/api";

export const route = defineRoute("/(auth)/connexion/email/")
  .config({ mode: "isr", revalidate: 3600 })
  .head(() => ({ meta: [{ title: "Connexion par e-mail — Spice World" }] }))
  .page(() => <EmailSignIn />);

function EmailSignIn() {
  const navigate = useNavigate();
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
                  callbackURL: `${window.location.origin}/compte`,
                  errorCallbackURL: `${window.location.origin}/connexion`,
                });
          return error?.code === "TWO_FACTOR_REQUIRED"
            ? TWO_FACTOR_REQUIRED
            : error?.message;
        }}
        verify={async ({ email, code }) => {
          const { error } = await authClient.signIn.emailOtp({
            email,
            otp: code,
          });
          if (error) {
            return error.code === "TWO_FACTOR_REQUIRED"
              ? TWO_FACTOR_REQUIRED
              : error.message;
          }
          await navigate({ to: "/compte" });
        }}
      />
      <Link className={authLink} to="/connexion">
        Retour à la connexion
      </Link>
    </AuthPanel>
  );
}

const TWO_FACTOR_REQUIRED =
  "Ce compte est protégé par la double authentification. Connectez-vous avec votre mot de passe.";
