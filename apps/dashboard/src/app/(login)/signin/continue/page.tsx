import { Spinner } from "@rechop/ui/components/spinner";
import { defineRoute } from "@teyik0/furin";
import { Link, useNavigate } from "@teyik0/furin/link";
import { useEffect, useState } from "react";

import { AuthHeading } from "../../../../components/auth-heading";
import { AgentWaiting } from "../../../../components/continue-to-agent";
import { agentRequest, continueToAgent } from "../../../../lib/agent-request";
import { landingPath } from "../../../../lib/api";
import { m } from "../../../../paraglide/messages";

export const route = defineRoute("/(login)/signin/continue/")
  .config({ mode: "ssg" })
  .head(() => ({ meta: [{ title: `${m.auth_continue_title()} — Rechop` }] }))
  .page(() => <Continue />);

function Continue() {
  const navigate = useNavigate();
  const [denied, setDenied] = useState<string>();
  const [agentWaits, setAgentWaits] = useState(false);

  useEffect(() => {
    const check = async () => {
      try {
        if (agentRequest()) {
          setAgentWaits(!(await continueToAgent()));
          return;
        }
        const landing = await landingPath();
        if ("error" in landing) {
          setDenied(landing.error);
          return;
        }
        await navigate({ to: landing.path, replace: true });
      } catch {
        setDenied(m.auth_check_failed_sign_in());
      }
    };
    check();
  }, [navigate]);

  if (agentWaits) {
    return <AgentWaiting title={m.auth_signed_in()} />;
  }
  return denied ? (
    <>
      <AuthHeading title={m.auth_no_access()}>{denied}</AuthHeading>
      <Link
        className="text-muted-foreground hover:text-foreground text-sm underline-offset-4 hover:underline"
        to="/signin"
      >
        {m.auth_back_to_sign_in()}
      </Link>
    </>
  ) : (
    <AuthHeading title={m.auth_continue_heading()}>
      <span className="inline-flex items-center gap-2">
        <Spinner />
        {m.auth_continue_checking()}
      </span>
    </AuthHeading>
  );
}
