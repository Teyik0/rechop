import { ForgotPasswordForm } from "@rechop/ui/components/forgot-password-form";
import { defineRoute } from "@teyik0/furin";
import { Link } from "@teyik0/furin/link";
import { t } from "elysia";

import { AuthHeading } from "../../../components/auth-heading";
import { agentRequest, useAgentLink } from "../../../lib/agent-request";
import { authClient } from "../../../lib/api";
import { invitationToReturnTo } from "../../../lib/sign-in";

export const route = defineRoute("/(login)/forgot-password/")
  .config({
    mode: "ssg",
    query: t.Object({ returnTo: t.Optional(t.String()) }),
  })
  .head(() => ({ meta: [{ title: "Forgot Password — Rechop" }] }))
  .page(() => (
    <>
      <AuthHeading title="Forgot your password?">
        Enter your email and we’ll send you a link to choose a new one.
      </AuthHeading>
      <ForgotPasswordForm
        action={async ({ email }) => {
          const invitation = invitationToReturnTo();
          const query = invitation
            ? `?${new URLSearchParams({ returnTo: invitation })}`
            : agentRequest();
          const { error } = await authClient.requestPasswordReset({
            email,
            redirectTo: `${window.location.origin}/reset-password${query}`,
          });
          return error
            ? error.message || "Request failed. Try again."
            : undefined;
        }}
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
      Back to Sign In
    </Link>
  );
}
