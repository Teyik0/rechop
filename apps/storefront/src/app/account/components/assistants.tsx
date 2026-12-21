import type { appItem } from "@rechop/server/modules/account/model";
import { useEffect, useRef, useState } from "react";

import { api } from "../../../lib/api";
import { formatDate } from "../../../lib/format";
import { textLink } from "../../../lib/styles";
import { m } from "../../../paraglide/messages";
import { Action, Failure, Item, Row } from "./row";

export function Assistants({
  apps,
  mcpUrl,
}: {
  apps: appItem[];
  mcpUrl: string;
}) {
  return (
    <div className="border-ink border-t">
      <Row label={m.account_connect_title()}>
        <Connect mcpUrl={mcpUrl} />
      </Row>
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

function Connect({ mcpUrl }: { mcpUrl: string }) {
  const [copied, setCopied] = useState<"prompt" | "url">();
  const [failed, setFailed] = useState<"prompt" | "url">();
  const prompt = m.account_connect_prompt_text({
    name: new URL(mcpUrl).host.replace(":", "__").replaceAll(".", "_"),
    url: mcpUrl,
  });
  const copy = async (what: "prompt" | "url") => {
    try {
      await navigator.clipboard.writeText(what === "url" ? mcpUrl : prompt);
      setCopied(what);
      setFailed(undefined);
    } catch {
      setCopied(undefined);
      setFailed(what);
    }
  };
  return (
    <div className="col-span-2 grid gap-3.5">
      <p className="text-mute max-w-[52ch] text-[13px]">
        {m.account_connect_hint()}
      </p>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <code
          className="border-ink/24 min-w-0 flex-1 truncate border bg-white px-3 py-2.5 font-mono text-[13px]"
          translate="no"
        >
          {mcpUrl}
        </code>
        <button className={textLink} onClick={() => copy("url")} type="button">
          <span aria-live="polite">
            {copied === "url"
              ? m.account_connect_copied()
              : m.account_connect_copy()}
          </span>
        </button>
      </div>
      {failed === "url" ? (
        <Failure>{m.account_connect_copy_failed()}</Failure>
      ) : null}
      <p className="text-mute text-[13px]">{m.account_connect_claude()}</p>
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-2">
        <p className="text-mute max-w-[52ch] min-w-0 flex-1 text-[13px]">
          {m.account_connect_prompt()}
        </p>
        <button
          className={textLink}
          onClick={() => copy("prompt")}
          title={prompt}
          type="button"
        >
          <span aria-live="polite">
            {copied === "prompt"
              ? m.account_connect_copied()
              : m.account_connect_prompt_copy()}
          </span>
        </button>
      </div>
      {failed === "prompt" ? (
        <>
          <Failure>{m.account_connect_prompt_copy_failed()}</Failure>
          <textarea
            aria-label={m.account_connect_prompt_label()}
            className="border-ink/24 h-48 border bg-white px-3 py-2.5 font-mono text-[13px]"
            onFocus={(event) => event.currentTarget.select()}
            readOnly
            translate="no"
            value={prompt}
          />
        </>
      ) : null}
    </div>
  );
}
