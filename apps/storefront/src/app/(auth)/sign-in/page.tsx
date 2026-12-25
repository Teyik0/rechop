import { FieldError, FieldSeparator } from "@rechop/ui/components/field";
import { SubmitButton } from "@rechop/ui/components/form";
import { GoogleSignInForm } from "@rechop/ui/components/google-sign-in-form";
import { SignInForm } from "@rechop/ui/components/sign-in-form";
import { defineRoute, useLocale } from "@teyik0/furin";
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
  useReturnSearch,
  useSearch,
} from "../../../lib/sign-in";
import { m } from "../../../paraglide/messages";
import { getLocale } from "../../../paraglide/runtime";

export const route = defineRoute("/(auth)/sign-in/")
  .config({
    mode: "isr",
    revalidate: 3600,
    query: t.Object({ error: t.Optional(t.String()) }),
  })
  .head(() => ({
    meta: [
      { title: m.auth_sign_in_meta_title() },
      { name: "description", content: m.auth_sign_in_meta_description() },
    ],
  }))
  .page(({ query: { error } }) => <SignIn failure={error} />);

const failureText = (code: string) => {
  if (code === "BANNED_USER") {
    return m.auth_sign_in_blocked();
  }
  return code === "INVALID_TOKEN"
    ? m.auth_sign_in_invalid_token()
    : m.auth_sign_in_failed();
};

function SignIn({ failure }: { failure?: string }) {
  const locale = useLocale();
  const navigate = useNavigate();
  const search = useSearch();
  const returnSearch = useReturnSearch();
  return (
    <AuthPanel tab="/sign-in">
      {failure ? <FieldError>{failureText(failure)}</FieldError> : null}
      <GoogleSignInForm action={signInWithGoogle} locale={getLocale()} />
      <PasskeySignIn />
      <FieldSeparator>{m.auth_or()}</FieldSeparator>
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
            to={`/forgot-password${returnSearch}`}
          >
            {m.auth_sign_in_forgot()}
          </Link>
        }
        locale={getLocale()}
      />
      <a className={authLink} href={`/${locale}/sign-in/email${search}`}>
        {m.auth_sign_in_email_code()}
      </a>
    </AuthPanel>
  );
}

function PasskeySignIn() {
  const navigate = useNavigate();
  const [error, signIn] = useActionState<string | undefined>(async () => {
    const { data, error: failure } = await authClient.signIn.passkey();
    if (failure) {
      return failure.message ?? m.auth_passkey_failed();
    }
    await finishSignIn(navigate, data);
  }, undefined);
  return (
    <form action={signIn} className="-mt-2 flex flex-col gap-3">
      <SubmitButton variant="outline">
        <FingerprintIcon data-icon="inline-start" />
        {m.auth_passkey_continue()}
      </SubmitButton>
      {error ? <FieldError>{error}</FieldError> : null}
    </form>
  );
}
