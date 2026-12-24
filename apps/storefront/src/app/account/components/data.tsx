import { useActionState } from "react";

import { authClient } from "../../../lib/auth";
import { deletionFailure } from "../../../lib/delete-account";
import { textLink } from "../../../lib/styles";
import { m } from "../../../paraglide/messages";
import { Failure, Row, Value } from "./row";

export function Data({ email }: { email: string }) {
  return (
    <div className="border-ink border-t">
      <Row label={m.account_export()}>
        <Value note={m.account_export_hint()}>{m.account_export_file()}</Value>
        <a
          className={textLink}
          download="account-data.json"
          href="/api/account/export"
        >
          {m.account_export_download()}
        </a>
      </Row>
      <DeleteRow email={email} />
    </div>
  );
}

function DeleteRow({ email }: { email: string }) {
  const [state, ask, pending] = useActionState<{
    error?: string;
    sent?: boolean;
  }>(async () => {
    const { error } = await authClient.deleteUser();
    return error ? { error: deletionFailure(error) } : { sent: true };
  }, {});
  return (
    <Row label={m.account_delete()}>
      <Value
        note={
          state.sent ? (
            <span role="status">{m.account_delete_sent({ email })}</span>
          ) : (
            m.account_delete_hint()
          )
        }
      >
        {m.account_delete_scope()}
      </Value>
      <form action={ask}>
        <button className={textLink} disabled={pending} type="submit">
          {m.account_delete_ask()}
        </button>
      </form>
      {state.error && !pending ? (
        <div className="col-span-full md:col-start-2">
          <Failure>{state.error}</Failure>
        </div>
      ) : null}
    </Row>
  );
}
