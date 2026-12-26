import { Button } from "@rechop/ui/components/button";
import { Spinner } from "@rechop/ui/components/spinner";
import { defineRoute } from "@teyik0/furin";
import { Link } from "@teyik0/furin/link";
import { t } from "elysia";
import { MailIcon } from "lucide-react";
import { useState, useTransition } from "react";

import { AuthHeading } from "../../../../components/auth-heading";
import { agentRequest, useAgentLink } from "../../../../lib/agent-request";
import { authClient } from "../../../../lib/api";
import { pageUrl } from "../../../../lib/links";
import { m } from "../../../../paraglide/messages";
import { WELCOME_PATH } from "../constants";

export const route = defineRoute("/(login)/signup/verification/")
  .config({
    mode: "ssg",
    query: t.Object({ email: t.Optional(t.String()) }),
  })
  .head(() => ({ meta: [{ title: `${m.auth_verify_title()} — Rechop` }] }))
  .page(() => <Verification />);

function Verification() {
  const [notice, setNotice] = useState<{ error: boolean; text: string }>();
  const [pending, startTransition] = useTransition();
  const agentLink = useAgentLink();
  const email = () =>
    new URLSearchParams(window.location.search).get("email") ?? "";

  return (
    <>
      <AuthHeading title={m.auth_verify_heading()}>
        {m.auth_verify_intro()}
      </AuthHeading>
      <Button
        disabled={pending}
        onClick={() =>
          startTransition(async () => {
            const { error } = await authClient.sendVerificationEmail({
              email: email(),
              callbackURL: pageUrl(`${WELCOME_PATH}${agentRequest()}`),
            });
            setNotice(
              error
                ? {
                    error: true,
                    text: error.message ?? m.auth_sending_failed(),
                  }
                : { error: false, text: m.auth_verify_sent() },
            );
          })
        }
        variant="outline"
      >
        {pending ? (
          <Spinner data-icon="inline-start" />
        ) : (
          <MailIcon data-icon="inline-start" />
        )}
        {m.auth_verify_resend()}
      </Button>
      {notice ? (
        <p
          aria-live="polite"
          className={
            notice.error
              ? "text-destructive text-sm"
              : "text-muted-foreground text-sm"
          }
          role={notice.error ? "alert" : "status"}
        >
          {notice.text}
        </p>
      ) : null}
      <Link
        className="text-muted-foreground hover:text-foreground text-sm underline-offset-4 hover:underline"
        to={agentLink("/signin")}
      >
        {m.auth_back_to_sign_in()}
      </Link>
    </>
  );
}
