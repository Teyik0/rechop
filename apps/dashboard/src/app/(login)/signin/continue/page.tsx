import { Spinner } from "@rechop/ui/components/spinner";
import { defineRoute } from "@teyik0/furin";
import { Link, useNavigate } from "@teyik0/furin/link";
import { useEffect, useState } from "react";

import { AuthHeading } from "../../../../components/auth-heading";
import { AgentWaiting } from "../../../../components/continue-to-agent";
import { agentRequest, continueToAgent } from "../../../../lib/agent-request";
import { landingPath } from "../../../../lib/api";

export const route = defineRoute("/(login)/signin/continue/")
  .config({ mode: "ssg" })
  .head(() => ({ meta: [{ title: "Signing In — Rechop" }] }))
  .page(() => <Continue />);

function Continue() {
  const navigate = useNavigate();
  const [denied, setDenied] = useState<string>();
  const [agentWaits, setAgentWaits] = useState(false);

  useEffect(() => {
    const check = async () => {
      try {
        if (agentRequest()) {
          setAgentWaits(!(await continueToAgent(navigate)));
          return;
        }
        const landing = await landingPath();
        if ("error" in landing) {
          setDenied(landing.error);
          return;
        }
        await navigate({ to: landing.path, replace: true });
      } catch {
        setDenied("We couldn’t check your account. Sign in again.");
      }
    };
    check();
  }, [navigate]);

  if (agentWaits) {
    return <AgentWaiting title="You’re signed in" />;
  }
  return denied ? (
    <>
      <AuthHeading title="No access">{denied}</AuthHeading>
      <Link
        className="text-muted-foreground hover:text-foreground text-sm underline-offset-4 hover:underline"
        to="/signin"
      >
        Back to Sign In
      </Link>
    </>
  ) : (
    <AuthHeading title="Signing you in…">
      <span className="inline-flex items-center gap-2">
        <Spinner />
        Checking your account.
      </span>
    </AuthHeading>
  );
}
