import { ForgotPasswordForm } from "@rechop/ui/components/forgot-password-form";
import { defineRoute } from "@teyik0/furin";
import { Link } from "@teyik0/furin/link";

import { authLink, AuthPanel } from "../../../components/auth-panel";
import { authClient } from "../../../lib/auth";
import { localURL, useReturnSearch } from "../../../lib/sign-in";
import { m } from "../../../paraglide/messages";
import { getLocale } from "../../../paraglide/runtime";

export const route = defineRoute("/(auth)/forgot-password/")
  .config({ mode: "isr", revalidate: 3600 })
  .head(() => ({
    meta: [
      { title: m.auth_forgot_meta_title() },
      { name: "description", content: m.auth_forgot_meta_description() },
    ],
  }))
  .page(ForgotPassword);

function ForgotPassword() {
  const returnSearch = useReturnSearch();
  return (
    <AuthPanel>
      <header>
        <h2>{m.auth_forgot_title()}</h2>
        <p>{m.auth_forgot_text()}</p>
      </header>
      <ForgotPasswordForm
        action={async ({ email }) => {
          const { error } = await authClient.requestPasswordReset({
            email,
            redirectTo: localURL(`/reset-password${returnSearch}`),
          });
          return error?.message;
        }}
        locale={getLocale()}
      />
      <Link className={authLink} to={`/sign-in${returnSearch}`}>
        {m.auth_back_to_sign_in()}
      </Link>
    </AuthPanel>
  );
}
