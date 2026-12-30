import { useState } from "react";

import { textLink } from "../../../lib/styles";
import { m } from "../../../paraglide/messages";
import { Failure, Row } from "./row";

const SHOP_MCP_PATH = "/shop/mcp";

export function Connect() {
  const mcpUrl = new URL(SHOP_MCP_PATH, window.location.origin).href;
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
    <div className="border-ink border-t">
      <Row label={m.account_connect_title()}>
        <div className="col-span-2 grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3.5">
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
            <button
              className={textLink}
              onClick={() => copy("url")}
              type="button"
            >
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
      </Row>
    </div>
  );
}
