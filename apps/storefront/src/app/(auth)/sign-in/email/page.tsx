import { EmailSignInForm } from "@spice-world/ui/components/email-sign-in-form";
import { defineRoute, useLocale } from "@teyik0/furin";
import { useNavigate } from "@teyik0/furin/link";

import { authLink, AuthPanel } from "../../../../components/auth-panel";
import { authClient } from "../../../../lib/auth";
import {
  afterSignInURL,
  finishSignIn,
  localURL,
  useSearch,
} from "../../../../lib/sign-in";
import { m } from "../../../../paraglide/messages";
import { getLocale } from "../../../../paraglide/runtime";

export const route = defineRoute("/(auth)/sign-in/email/")
  .config({ mode: "isr", revalidate: 3600 })
  .head(() => ({
    meta: [
      { title: m.auth_email_meta_title() },
      { name: "description", content: m.auth_email_meta_description() },
    ],
  }))
  .page(() => <EmailSignIn />);

function EmailSignIn() {
  const locale = useLocale();
  const navigate = useNavigate();
  const search = useSearch();
  return (
    <AuthPanel>
      <header>
        <h2>{m.auth_email_title()}</h2>
        <p>{m.auth_email_text()}</p>
      </header>
      <EmailSignInForm
        locale={getLocale()}
        send={async ({ email, method }) => {
          const { error } =
            method === "code"
              ? await authClient.emailOtp.sendVerificationOtp({
                  email,
                  type: "sign-in",
                })
              : await authClient.signIn.magicLink({
                  email,
                  callbackURL: afterSignInURL(),
                  errorCallbackURL: localURL(
                    `/sign-in${window.location.search}`,
                  ),
                });
          return error?.code === "TWO_FACTOR_REQUIRED"
            ? m.auth_email_two_factor_required()
            : error?.message;
        }}
        verify={async ({ email, code }) => {
          const { data, error } = await authClient.signIn.emailOtp({
            email,
            otp: code,
          });
          if (error) {
            return error.code === "TWO_FACTOR_REQUIRED"
              ? m.auth_email_two_factor_required()
              : error.message;
          }
          await finishSignIn(navigate, data);
        }}
      />
      <a className={authLink} href={`/${locale}/sign-in${search}`}>
        {m.auth_back_to_sign_in()}
      </a>
    </AuthPanel>
  );
}
