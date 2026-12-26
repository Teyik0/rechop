import { ParaglideMessage } from "@inlang/paraglide-js-react";
import { ResetPasswordForm } from "@rechop/ui/components/reset-password-form";
import { defineRoute } from "@teyik0/furin";
import { Link } from "@teyik0/furin/link";
import { t } from "elysia";
import type { ReactNode } from "react";

import { AuthHeading } from "../../../components/auth-heading";
import { useAgentLink } from "../../../lib/agent-request";
import { authClient } from "../../../lib/api";
import { localized } from "../../../lib/links";
import { invitationIn } from "../../../lib/sign-in";
import { m } from "../../../paraglide/messages";
import { getLocale } from "../../../paraglide/runtime";

export const route = defineRoute("/(login)/reset-password/")
  .config({
    mode: "ssr",
    query: t.Object({
      returnTo: t.Optional(t.String()),
      token: t.Optional(t.String()),
    }),
  })
  .head(() => ({ meta: [{ title: `${m.auth_reset_title()} — Rechop` }] }))
  .page(({ query: { returnTo, token } }) => {
    const invitation = invitationIn(returnTo);
    const goBack = invitation ? (
      <a className={backLink} href={localized(invitation)}>
        {m.auth_back_to_invitation()}
      </a>
    ) : (
      <BackToSignIn />
    );
    if (token) {
      return (
        <>
          <AuthHeading title={m.auth_reset_heading()}>
            {m.auth_reset_intro()}
          </AuthHeading>
          <ResetPasswordForm
            action={async ({ newPassword }) => {
              const { error } = await authClient.resetPassword({
                newPassword,
                token,
              });
              return error ? m.auth_reset_expired() : undefined;
            }}
            locale={getLocale()}
          />
          {goBack}
        </>
      );
    }

    return (
      <>
        <AuthHeading title={m.auth_reset_invalid_heading()}>
          <ParaglideMessage
            markup={{
              link: ({ children }) => (
                <RequestNewLink invitation={invitation}>
                  {children}
                </RequestNewLink>
              ),
            }}
            message={m.auth_reset_invalid}
          />
        </AuthHeading>
        {goBack}
      </>
    );
  });

function BackToSignIn() {
  const agentLink = useAgentLink();
  return (
    <Link className={backLink} to={agentLink("/signin")}>
      {m.auth_back_to_sign_in()}
    </Link>
  );
}

function RequestNewLink({
  children,
  invitation,
}: {
  children: ReactNode;
  invitation: string | null;
}) {
  const agentLink = useAgentLink();
  return invitation ? (
    <Link
      className={newLink}
      search={{ returnTo: invitation }}
      to="/forgot-password"
    >
      {children}
    </Link>
  ) : (
    <Link className={newLink} to={agentLink("/forgot-password")}>
      {children}
    </Link>
  );
}

const newLink = "text-foreground underline underline-offset-4";

const backLink =
  "text-muted-foreground hover:text-foreground text-sm underline-offset-4 hover:underline";
