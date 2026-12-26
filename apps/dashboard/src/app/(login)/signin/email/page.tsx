import { EmailSignInForm } from "@rechop/ui/components/email-sign-in-form";
import { defineRoute } from "@teyik0/furin";
import { Link, useRouter } from "@teyik0/furin/link";
import { t } from "elysia";

import { AuthHeading } from "../../../../components/auth-heading";
import { agentRequest, useAgentLink } from "../../../../lib/agent-request";
import { authClient } from "../../../../lib/api";
import { pageUrl } from "../../../../lib/links";
import { finishSignIn, invitationToReturnTo } from "../../../../lib/sign-in";
import { m } from "../../../../paraglide/messages";
import { getLocale } from "../../../../paraglide/runtime";

export const route = defineRoute("/(login)/signin/email/")
  .config({
    mode: "ssg",
    query: t.Object({ returnTo: t.Optional(t.String()) }),
  })
  .head(() => ({ meta: [{ title: `${m.auth_email_title()} — Rechop` }] }))
  .page(() => <EmailSignIn />);

function EmailSignIn() {
  const { navigate } = useRouter();
  const agentLink = useAgentLink();
  return (
    <>
      <AuthHeading title={m.auth_email_heading()}>
        {m.auth_email_intro()}
      </AuthHeading>
      <EmailSignInForm
        locale={getLocale()}
        send={async ({ email, method }) => {
          const invitation = invitationToReturnTo();
          const page = agentRequest();
          const { error } =
            method === "code"
              ? await authClient.emailOtp.sendVerificationOtp({
                  email,
                  type: "sign-in",
                })
              : await authClient.signIn.magicLink({
                  email,
                  callbackURL: pageUrl(invitation ?? `/signin/continue${page}`),
                  errorCallbackURL: pageUrl(invitation ?? `/signin${page}`),
                });
          return error ? error.message || m.auth_sending_failed() : undefined;
        }}
        verify={async ({ email, code }) => {
          const { data, error } = await authClient.signIn.emailOtp({
            email,
            otp: code,
          });
          if (error) {
            return error.message ?? m.auth_code_expired();
          }
          return await finishSignIn(navigate, data);
        }}
      />
      <Link
        className="text-muted-foreground hover:text-foreground text-sm underline-offset-4 hover:underline"
        to={agentLink("/signin")}
      >
        {m.auth_back_to_sign_in()}
      </Link>
    </>
  );
}
