import { FieldSeparator } from "@spice-world/ui/components/field";
import { GoogleSignInForm } from "@spice-world/ui/components/google-sign-in-form";
import { SignUpForm } from "@spice-world/ui/components/sign-up-form";
import { defineRoute } from "@teyik0/furin";
import { useRouter } from "@teyik0/furin/link";

import { AuthPanel } from "../../../components/auth-panel";
import { authClient } from "../../../lib/auth";
import {
  afterSignInURL,
  signInWithGoogle,
  toVerification,
} from "../../../lib/sign-in";

export const route = defineRoute("/(auth)/inscription/")
  .config({ mode: "isr", revalidate: 3600 })
  .head(() => ({
    meta: [
      { title: "Créer un compte — Spice World" },
      {
        name: "description",
        content:
          "Créez votre compte Spice World pour commander nos épices d’exception.",
      },
    ],
  }))
  .page(() => <SignUp />);

function SignUp() {
  const { navigate } = useRouter();
  return (
    <AuthPanel tab="/inscription">
      <GoogleSignInForm action={signInWithGoogle} locale="fr" />
      <FieldSeparator>ou</FieldSeparator>
      <SignUpForm
        action={async ({ email, name, password }) => {
          const { error } = await authClient.signUp.email({
            email,
            name,
            password,
            callbackURL: afterSignInURL(),
          });
          if (error) {
            return error.message;
          }
          await toVerification(navigate, email);
        }}
        locale="fr"
      />
    </AuthPanel>
  );
}
