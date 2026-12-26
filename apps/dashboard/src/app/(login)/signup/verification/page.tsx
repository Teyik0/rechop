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
import { WELCOME_PATH } from "../constants";

export const route = defineRoute("/(login)/signup/verification/")
  .config({
    mode: "ssg",
    query: t.Object({ email: t.Optional(t.String()) }),
  })
  .head(() => ({ meta: [{ title: "Check Your Inbox — Rechop" }] }))
  .page(() => <Verification />);

function Verification() {
  const [notice, setNotice] = useState<{ error: boolean; text: string }>();
  const [pending, startTransition] = useTransition();
  const agentLink = useAgentLink();
  const email = () =>
    new URLSearchParams(window.location.search).get("email") ?? "";

  return (
    <>
      <AuthHeading title="Check your inbox">
        We sent a confirmation link to your email address. Open it on this
        device to name your store.
      </AuthHeading>
      <Button
        disabled={pending}
        onClick={() =>
          startTransition(async () => {
            const { error } = await authClient.sendVerificationEmail({
              email: email(),
              callbackURL: `${window.location.origin}${WELCOME_PATH}${agentRequest()}`,
            });
            setNotice(
              error
                ? {
                    error: true,
                    text: error.message ?? "Sending failed. Try again.",
                  }
                : { error: false, text: "We sent a new link." },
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
        Send the Link Again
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
        Back to Sign In
      </Link>
    </>
  );
}
