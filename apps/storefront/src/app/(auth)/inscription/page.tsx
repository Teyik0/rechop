import { FieldSeparator } from "@spice-world/ui/components/field";
import { GoogleSignInForm } from "@spice-world/ui/components/google-sign-in-form";
import { SignUpForm } from "@spice-world/ui/components/sign-up-form";
import { defineRoute } from "@teyik0/furin";
import { useNavigate } from "@teyik0/furin/link";

import { AuthPanel } from "../../../components/auth-panel";
import { authClient } from "../../../lib/api";
import { RETRY, signInWithGoogle } from "../../../lib/sign-in";

export const route = defineRoute("/(auth)/inscription/")
  .config({ mode: "ssg" })
  .head(() => ({ meta: [{ title: "Créer un compte — Spice World" }] }))
  .page(() => <SignUp />);

function SignUp() {
  const navigate = useNavigate();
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
            callbackURL: `${window.location.origin}/compte`,
          });
          if (error) {
            return error.message ?? RETRY;
          }
          await navigate({
            to: "/inscription/verification",
            search: { email },
          });
        }}
        locale="fr"
      />
      <p className="legal">
        En créant un compte, vous acceptez nos conditions de vente.
      </p>
    </AuthPanel>
  );
}
