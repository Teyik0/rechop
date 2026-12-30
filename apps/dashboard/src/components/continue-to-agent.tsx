import { Button } from "@rechop/ui/components/button";
import { Spinner } from "@rechop/ui/components/spinner";
import { useEffect, useState } from "react";

import { continueToAgent } from "../lib/agent-request";
import { openPage } from "../lib/links";
import { m } from "../paraglide/messages";
import { AuthHeading } from "./auth-heading";

export function AgentWaiting({ title }: { title: string }) {
  return (
    <>
      <AuthHeading title={title}>{m.auth_agent_waiting()}</AuthHeading>
      <Button onClick={() => openPage("/")} variant="outline">
        {m.auth_agent_open_dashboard()}
      </Button>
    </>
  );
}

export function ContinueToAgent({ waiting }: { waiting: string }) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const resume = async () => {
      try {
        setFailed(!(await continueToAgent()));
      } catch {
        setFailed(true);
      }
    };
    resume();
  }, []);

  return failed ? (
    <AgentWaiting title={waiting} />
  ) : (
    <AuthHeading title={m.auth_agent_connecting()}>
      <span className="inline-flex items-center gap-2">
        <Spinner />
        {m.auth_agent_moment()}
      </span>
    </AuthHeading>
  );
}
