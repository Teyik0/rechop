import { FieldSeparator } from "@rechop/ui/components/field";
import { GoogleSignInForm } from "@rechop/ui/components/google-sign-in-form";
import { SignUpForm } from "@rechop/ui/components/sign-up-form";
import { defineRoute } from "@teyik0/furin";
import { useRouter } from "@teyik0/furin/link";

import { AuthPanel } from "../../../components/auth-panel";
import { authClient } from "../../../lib/auth";
import {
  afterSignInURL,
  signInWithGoogle,
  toVerification,
} from "../../../lib/sign-in";
import { m } from "../../../paraglide/messages";
import { getLocale } from "../../../paraglide/runtime";

export const route = defineRoute("/(auth)/sign-up/")
  .config({ mode: "isr", revalidate: 3600 })
  .head(() => ({
    meta: [
      { title: m.auth_sign_up_meta_title() },
      { name: "description", content: m.auth_sign_up_meta_description() },
    ],
  }))
  .page(() => <SignUp />);

function SignUp() {
  const { navigate } = useRouter();
  return (
    <AuthPanel tab="/sign-up">
      <GoogleSignInForm action={signInWithGoogle} locale={getLocale()} />
      <FieldSeparator>{m.auth_or()}</FieldSeparator>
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
        locale={getLocale()}
      />
    </AuthPanel>
  );
}
