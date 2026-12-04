import { FieldError, FieldSeparator } from "@spice-world/ui/components/field";
import { GoogleSignInForm } from "@spice-world/ui/components/google-sign-in-form";
import { SignInForm } from "@spice-world/ui/components/sign-in-form";
import { defineRoute } from "@teyik0/furin";
import { Link, useNavigate } from "@teyik0/furin/link";
import { t } from "elysia";

import { authLink, AuthPanel } from "../../../components/auth-panel";
import { authClient } from "../../../lib/api";
import { signInWithGoogle } from "../../../lib/sign-in";

export const route = defineRoute("/(auth)/connexion/")
  .config({
    mode: "isr",
    revalidate: 3600,
    query: t.Object({ error: t.Optional(t.String()) }),
  })
  .head(() => ({ meta: [{ title: "Connexion — Spice World" }] }))
  .page(({ query: { error } }) => <SignIn failure={error} />);

function SignIn({ failure }: { failure?: string }) {
  const navigate = useNavigate();
  return (
    <AuthPanel tab="/connexion">
      {failure ? (
        <FieldError>
          {failure === "INVALID_TOKEN"
            ? "Ce lien de connexion est invalide ou a expiré. Demandez-en un nouveau."
            : "La connexion a échoué. Réessayez."}
        </FieldError>
      ) : null}
      <GoogleSignInForm action={signInWithGoogle} locale="fr" />
      <FieldSeparator>ou</FieldSeparator>
      <SignInForm
        action={async ({ email, password, rememberMe }) => {
          const { data, error } = await authClient.signIn.email({
            email,
            password,
            rememberMe,
            callbackURL: `${window.location.origin}/compte`,
          });
          if (error?.code === "EMAIL_NOT_VERIFIED") {
            await navigate({
              to: "/inscription/verification",
              search: { email },
            });
            return;
          }
          if (error) {
            return error.message;
          }
          await navigate({
            to:
              "twoFactorRedirect" in data && data.twoFactorRedirect
                ? "/connexion/2fa"
                : "/compte",
          });
        }}
        forgotPassword={
          <Link
            className={`${authLink} ml-auto text-xs`}
            to="/mot-de-passe-oublie"
          >
            Oublié&nbsp;?
          </Link>
        }
        locale="fr"
      />
      <Link className={authLink} to="/connexion/email">
        Recevoir un code par e-mail
      </Link>
    </AuthPanel>
  );
}
