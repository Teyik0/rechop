import { FieldError, FieldSeparator } from "@spice-world/ui/components/field";
import { SubmitButton } from "@spice-world/ui/components/form";
import { GoogleSignInForm } from "@spice-world/ui/components/google-sign-in-form";
import { SignInForm } from "@spice-world/ui/components/sign-in-form";
import { defineRoute } from "@teyik0/furin";
import { Link, useNavigate } from "@teyik0/furin/link";
import { t } from "elysia";
import { FingerprintIcon } from "lucide-react";
import { useActionState } from "react";

import { authLink, AuthPanel } from "../../../components/auth-panel";
import { authClient } from "../../../lib/auth";
import {
  afterSignInURL,
  finishSignIn,
  signInWithGoogle,
  toVerification,
  useSearch,
} from "../../../lib/sign-in";

export const route = defineRoute("/(auth)/connexion/")
  .config({
    mode: "isr",
    revalidate: 3600,
    query: t.Object({ error: t.Optional(t.String()) }),
  })
  .head(() => ({
    meta: [
      { title: "Connexion — Spice World" },
      {
        name: "description",
        content:
          "Connectez-vous à votre compte Spice World pour retrouver votre panier et vos commandes.",
      },
    ],
  }))
  .page(({ query: { error } }) => <SignIn failure={error} />);

function SignIn({ failure }: { failure?: string }) {
  const navigate = useNavigate();
  const search = useSearch();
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
      <PasskeySignIn />
      <FieldSeparator>ou</FieldSeparator>
      <SignInForm
        action={async ({ email, password, rememberMe }) => {
          const { data, error } = await authClient.signIn.email({
            email,
            password,
            rememberMe,
            callbackURL: afterSignInURL(),
          });
          if (error?.code === "EMAIL_NOT_VERIFIED") {
            await toVerification(navigate, email);
            return;
          }
          if (error) {
            return error.message;
          }
          await finishSignIn(navigate, data);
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
      <a className={authLink} href={`/connexion/email${search}`}>
        Recevoir un code par e-mail
      </a>
    </AuthPanel>
  );
}

function PasskeySignIn() {
  const navigate = useNavigate();
  const [error, signIn] = useActionState<string | undefined>(async () => {
    const { data, error: failure } = await authClient.signIn.passkey();
    if (failure) {
      return failure.message ?? "La connexion par clé d’accès a échoué.";
    }
    await finishSignIn(navigate, data);
  }, undefined);
  return (
    <form action={signIn} className="-mt-2 flex flex-col gap-3">
      <SubmitButton variant="outline">
        <FingerprintIcon data-icon="inline-start" />
        Continuer avec une clé d’accès
      </SubmitButton>
      {error ? <FieldError>{error}</FieldError> : null}
    </form>
  );
}
