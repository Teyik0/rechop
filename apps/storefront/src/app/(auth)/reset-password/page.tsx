import { ParaglideMessage } from "@inlang/paraglide-js-react";
import { ResetPasswordForm } from "@rechop/ui/components/reset-password-form";
import { defineRoute } from "@teyik0/furin";
import { Link } from "@teyik0/furin/link";
import { t } from "elysia";

import { authLink, AuthPanel } from "../../../components/auth-panel";
import { authClient } from "../../../lib/auth";
import { useReturnSearch } from "../../../lib/sign-in";
import { m } from "../../../paraglide/messages";
import { getLocale } from "../../../paraglide/runtime";

export const route = defineRoute("/(auth)/reset-password/")
  .config({ mode: "ssr", query: t.Object({ token: t.Optional(t.String()) }) })
  .head(() => ({
    meta: [
      { title: m.auth_reset_meta_title() },
      { name: "description", content: m.auth_reset_meta_description() },
      { name: "robots", content: "noindex" },
    ],
  }))
  .page(({ query: { token } }) => <ResetPassword token={token} />);

function ResetPassword({ token }: { token?: string }) {
  const returnSearch = useReturnSearch();
  return (
    <AuthPanel>
      {token ? (
        <>
          <header>
            <h2>{m.auth_reset_title()}</h2>
            <p>{m.auth_reset_hint()}</p>
          </header>
          <ResetPasswordForm
            action={async ({ newPassword }) => {
              const { error } = await authClient.resetPassword({
                newPassword,
                token,
              });
              if (!error) {
                return;
              }
              return error.code === "INVALID_TOKEN"
                ? m.auth_reset_expired()
                : error.message;
            }}
            locale={getLocale()}
          />
        </>
      ) : (
        <header>
          <h2>{m.auth_reset_invalid_title()}</h2>
          <p>
            <ParaglideMessage
              markup={{
                link: ({ children }) => (
                  <Link
                    className={authLink}
                    to={`/forgot-password${returnSearch}`}
                  >
                    {children}
                  </Link>
                ),
              }}
              message={m.auth_reset_invalid_text}
            />
          </p>
        </header>
      )}
      <Link className={authLink} to={`/sign-in${returnSearch}`}>
        {m.auth_back_to_sign_in()}
      </Link>
    </AuthPanel>
  );
}
