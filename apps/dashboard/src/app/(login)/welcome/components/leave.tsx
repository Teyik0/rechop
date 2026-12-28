import { useActionState } from "react";

import { authClient } from "../../../../lib/api";
import { m } from "../../../../paraglide/messages";

const link =
  "hover:text-foreground cursor-pointer underline underline-offset-4 disabled:cursor-default disabled:no-underline";

export function Leave({ email }: { email: string }) {
  const [state, ask, pending] = useActionState<{
    failed?: boolean;
    sent?: boolean;
  }>(async () => {
    const { error } = await authClient.deleteUser({});
    return error ? { failed: true } : { sent: true };
  }, {});
  return (
    <footer className="text-muted-foreground flex flex-col gap-2 border-t pt-6 text-sm">
      <p>{m.auth_leave_intro()}</p>
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        <a className={link} download href="/api/account/export">
          {m.auth_leave_export()}
        </a>
        <form action={ask}>
          <button
            className={link}
            disabled={pending || state.sent}
            type="submit"
          >
            {m.auth_leave_delete()}
          </button>
        </form>
      </div>
      {state.sent ? <p role="status">{m.auth_leave_sent({ email })}</p> : null}
      {state.failed && !pending ? (
        <p className="text-destructive" role="alert">
          {m.auth_leave_failed()}
        </p>
      ) : null}
    </footer>
  );
}
