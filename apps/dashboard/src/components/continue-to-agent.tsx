import { Button } from "@rechop/ui/components/button";
import { Spinner } from "@rechop/ui/components/spinner";
import { Link, useNavigate } from "@teyik0/furin/link";
import { useEffect, useState } from "react";

import { continueToAgent } from "../lib/agent-request";
import { AuthHeading } from "./auth-heading";

export function AgentWaiting({ title }: { title: string }) {
  return (
    <>
      <AuthHeading title={title}>
        Go back to your assistant and say “continue”: it will connect in one
        step.
      </AuthHeading>
      <Button nativeButton={false} render={<Link to="/" />} variant="outline">
        Open the Dashboard
      </Button>
    </>
  );
}

export function ContinueToAgent({ waiting }: { waiting: string }) {
  const navigate = useNavigate();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const resume = async () => {
      try {
        setFailed(!(await continueToAgent(navigate)));
      } catch {
        setFailed(true);
      }
    };
    resume();
  }, [navigate]);

  return failed ? (
    <AgentWaiting title={waiting} />
  ) : (
    <AuthHeading title="Connecting your assistant…">
      <span className="inline-flex items-center gap-2">
        <Spinner />
        One moment.
      </span>
    </AuthHeading>
  );
}
