import { ForgotPasswordForm } from "@rechop/ui/components/forgot-password-form";
import { defineRoute } from "@teyik0/furin";
import { Link } from "@teyik0/furin/link";
import { t } from "elysia";

import { AuthHeading } from "../../../components/auth-heading";
import { agentRequest, useAgentLink } from "../../../lib/agent-request";
import { authClient } from "../../../lib/api";
import { pageUrl } from "../../../lib/links";
import { invitationToReturnTo } from "../../../lib/sign-in";
import { m } from "../../../paraglide/messages";
import { getLocale } from "../../../paraglide/runtime";

export const route = defineRoute("/(login)/forgot-password/")
  .config({
    mode: "ssg",
    query: t.Object({ returnTo: t.Optional(t.String()) }),
  })
  .head(() => ({ meta: [{ title: `${m.auth_forgot_title()} — Rechop` }] }))
  .page(() => (
    <>
      <AuthHeading title={m.auth_forgot_heading()}>
        {m.auth_forgot_intro()}
      </AuthHeading>
      <ForgotPasswordForm
        action={async ({ email }) => {
          const invitation = invitationToReturnTo();
          const query = invitation
            ? `?${new URLSearchParams({ returnTo: invitation })}`
            : agentRequest();
          const { error } = await authClient.requestPasswordReset({
            email,
            redirectTo: pageUrl(`/reset-password${query}`),
          });
          return error ? error.message || m.auth_forgot_failed() : undefined;
        }}
        locale={getLocale()}
      />
      <BackToSignIn />
    </>
  ));

function BackToSignIn() {
  const agentLink = useAgentLink();
  return (
    <Link
      className="text-muted-foreground hover:text-foreground text-sm underline-offset-4 hover:underline"
      to={agentLink("/signin")}
    >
      {m.auth_back_to_sign_in()}
    </Link>
  );
}
