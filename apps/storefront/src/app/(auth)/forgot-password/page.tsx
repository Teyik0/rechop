import { ForgotPasswordForm } from "@spice-world/ui/components/forgot-password-form";
import { defineRoute } from "@teyik0/furin";
import { Link } from "@teyik0/furin/link";

import { authLink, AuthPanel } from "../../../components/auth-panel";
import { authClient } from "../../../lib/auth";
import { localURL } from "../../../lib/sign-in";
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
  .page(() => (
    <AuthPanel>
      <header>
        <h2>{m.auth_forgot_title()}</h2>
        <p>{m.auth_forgot_text()}</p>
      </header>
      <ForgotPasswordForm
        action={async ({ email }) => {
          const { error } = await authClient.requestPasswordReset({
            email,
            redirectTo: localURL("/reset-password"),
          });
          return error?.message;
        }}
        locale={getLocale()}
      />
      <Link className={authLink} to="/sign-in">
        {m.auth_back_to_sign_in()}
      </Link>
    </AuthPanel>
  ));
