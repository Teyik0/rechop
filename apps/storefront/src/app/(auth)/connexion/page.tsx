import { FieldSeparator } from "@spice-world/ui/components/field";
import { GoogleSignInForm } from "@spice-world/ui/components/google-sign-in-form";
import { SignInForm } from "@spice-world/ui/components/sign-in-form";
import { defineRoute } from "@teyik0/furin";
import { Link, useNavigate } from "@teyik0/furin/link";

import { AuthPanel } from "../../../components/auth-panel";
import { authClient } from "../../../lib/api";
import { RETRY, signInWithGoogle } from "../../../lib/sign-in";

export const route = defineRoute("/(auth)/connexion/")
  .config({ mode: "ssg" })
  .head(() => ({ meta: [{ title: "Connexion — Spice World" }] }))
  .page(() => <SignIn />);

function SignIn() {
  const navigate = useNavigate();
  return (
    <AuthPanel tab="/connexion">
      <GoogleSignInForm action={signInWithGoogle} locale="fr" />
      <FieldSeparator>ou</FieldSeparator>
      <SignInForm
        action={async ({ email, password, rememberMe }) => {
          const { data, error } = await authClient.signIn.email({
            email,
            password,
            rememberMe,
          });
          if (error?.code === "EMAIL_NOT_VERIFIED") {
            await navigate({
              to: "/inscription/verification",
              search: { email },
            });
            return;
          }
          if (error) {
            return error.message ?? RETRY;
          }
          await navigate({
            to:
              "twoFactorRedirect" in data && data.twoFactorRedirect
                ? "/connexion/2fa"
                : "/compte",
          });
        }}
        forgotPassword={
          <Link className="auth-link" to="/mot-de-passe-oublie">
            Oublié&nbsp;?
          </Link>
        }
        locale="fr"
      />
      <Link className="auth-link" to="/connexion/email">
        Recevoir un code par e-mail
      </Link>
    </AuthPanel>
  );
}
