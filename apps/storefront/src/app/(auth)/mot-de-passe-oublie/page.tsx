import { ForgotPasswordForm } from "@spice-world/ui/components/forgot-password-form";
import { defineRoute } from "@teyik0/furin";
import { Link } from "@teyik0/furin/link";

import { authLink, AuthPanel } from "../../../components/auth-panel";
import { authClient } from "../../../lib/api";
import { authError } from "../../../lib/sign-in";

export const route = defineRoute("/(auth)/mot-de-passe-oublie/")
  .config({ mode: "isr", revalidate: 3600 })
  .head(() => ({ meta: [{ title: "Mot de passe oublié — Spice World" }] }))
  .page(() => (
    <AuthPanel>
      <header>
        <h2>Mot de passe oublié&nbsp;?</h2>
        <p>
          Saisissez votre e-mail, nous vous enverrons un lien pour en choisir un
          nouveau.
        </p>
      </header>
      <ForgotPasswordForm
        action={async ({ email }) => {
          const { error } = await authClient.requestPasswordReset({
            email,
            redirectTo: `${window.location.origin}/reinitialiser-mot-de-passe`,
          });
          return error ? authError(error) : undefined;
        }}
        locale="fr"
      />
      <Link className={authLink} to="/connexion">
        Retour à la connexion
      </Link>
    </AuthPanel>
  ));
