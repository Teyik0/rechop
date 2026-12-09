import type { appItem } from "@spice-world/server/modules/users/model";
import { useEffect, useRef, useState } from "react";

import { api } from "../../../lib/api";
import { formatDate } from "../../../lib/format";
import { textLink } from "../../../lib/styles";
import { m } from "../../../paraglide/messages";
import { Action, Item, Row } from "./row";

export function Assistants({ apps }: { apps: appItem[] }) {
  return (
    <div className="border-ink border-t">
      <Row label={m.account_assistants_title()}>
        <div className="col-span-2 grid gap-3.5">
          <p className="text-mute max-w-[52ch] text-[13px]">
            {m.account_assistants_hint()}
          </p>
          {apps.length ? (
            <ul>
              {apps.map((app) => {
                const access = app.scopes.some((scope) =>
                  scope.endsWith(":write"),
                )
                  ? m.account_assistant_write
                  : m.account_assistant_read;
                return (
                  <Item
                    action={<Revoke clientId={app.clientId} />}
                    detail={access({ date: formatDate(app.createdAt) })}
                    key={app.clientId}
                    name={app.name ?? m.account_assistant()}
                  />
                );
              })}
            </ul>
          ) : (
            <p>{m.account_assistants_empty()}</p>
          )}
        </div>
      </Row>
    </div>
  );
}

function Revoke({ clientId }: { clientId: string }) {
  const [confirming, setConfirming] = useState<boolean>();
  const [revoking, setRevoking] = useState(false);
  const controls = useRef<HTMLSpanElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (confirming) {
      controls.current?.querySelector("button")?.focus();
    }
    if (confirming === false) {
      trigger.current?.focus();
    }
  }, [confirming]);
  return confirming ? (
    <span
      className="flex items-start gap-4"
      onSubmitCapture={() => setRevoking(true)}
      ref={controls}
    >
      <Action
        className={textLink}
        run={async () => {
          try {
            const { error } = await api.account.apps({ clientId }).delete();
            return (
              error && {
                message: error.value.detail ?? error.value.title,
              }
            );
          } finally {
            setRevoking(false);
          }
        }}
      >
        {m.account_assistant_revoke_confirm()}
      </Action>
      <button
        className={textLink}
        disabled={revoking}
        onClick={() => setConfirming(false)}
        type="button"
      >
        {m.account_cancel()}
      </button>
    </span>
  ) : (
    <button
      className={textLink}
      onClick={() => setConfirming(true)}
      ref={trigger}
      type="button"
    >
      {m.account_assistant_revoke()}
    </button>
  );
}
