import { FieldSeparator } from "@spice-world/ui/components/field";
import { GoogleSignInForm } from "@spice-world/ui/components/google-sign-in-form";
import { SignUpForm } from "@spice-world/ui/components/sign-up-form";
import { defineRoute } from "@teyik0/furin";
import { useNavigate } from "@teyik0/furin/link";

import { AuthPanel } from "../../../components/auth-panel";
import { authClient } from "../../../lib/api";
import { authError, signInWithGoogle } from "../../../lib/sign-in";

export const route = defineRoute("/(auth)/inscription/")
  .config({ mode: "isr", revalidate: 3600 })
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
            return authError(error);
          }
          await navigate({
            to: "/inscription/verification",
            search: { email },
          });
        }}
        locale="fr"
      />
    </AuthPanel>
  );
}
