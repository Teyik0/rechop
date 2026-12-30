import { Button, buttonVariants } from "@rechop/ui/components/button";
import { CheckIcon, CopyIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { SettingsCard } from "../../../../../components/settings-card";
import { m } from "../../../../../paraglide/messages";

export function ConnectCard({ mcpUrl }: { mcpUrl: string }) {
  const [copied, setCopied] = useState<string>();
  const clients = [
    [
      m.account_connect_any(),
      m.account_connect_any_hint(),
      setupPrompt(mcpUrl),
    ],
    ["Claude", m.account_connect_claude_hint(), mcpUrl],
    [
      "Claude Code",
      m.account_connect_claude_code_hint(),
      `claude mcp add --transport http rechop ${mcpUrl}`,
    ],
    [
      "Codex",
      m.account_connect_codex_hint(),
      `codex mcp add rechop --url ${mcpUrl} && codex mcp login rechop`,
    ],
  ] as const;
  const cursor = `cursor://anysphere.cursor-deeplink/mcp/install?name=rechop&config=${btoa(JSON.stringify({ url: mcpUrl }))}`;
  const vscode = `vscode:mcp/install?${encodeURIComponent(JSON.stringify({ name: "rechop", type: "http", url: mcpUrl }))}`;

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(text);
    } catch {
      toast.error(m.account_connect_copy_failed());
    }
  };

  return (
    <SettingsCard
      className="@3xl/main:col-span-2"
      description={m.account_connect_hint()}
      footer={
        <>
          <span>{m.account_connect_one_click()}</span>
          <span className="flex gap-2">
            <a
              className={buttonVariants({
                className: "text-foreground",
                size: "sm",
                variant: "outline",
              })}
              href={cursor}
            >
              {m.account_connect_cursor()}
            </a>
            <a
              className={buttonVariants({
                className: "text-foreground",
                size: "sm",
                variant: "outline",
              })}
              href={vscode}
            >
              {m.account_connect_vscode()}
            </a>
          </span>
        </>
      }
      title={m.account_connect()}
    >
      <ul className="divide-y border-t">
        {clients.map(([client, hint, text]) => (
          <li
            className="grid items-center gap-x-3 gap-y-1 px-4 py-3 @xl/main:grid-cols-[9rem_minmax(0,1fr)]"
            key={client}
          >
            <span className="grid text-sm">
              <span className="font-medium">{client}</span>
              <span className="text-muted-foreground text-xs">{hint}</span>
            </span>
            <div className="bg-muted/40 flex min-w-0 items-center gap-2 rounded-md border py-1 pr-1 pl-2.5">
              <code
                className="min-w-0 flex-1 truncate font-mono text-xs"
                title={text}
                translate="no"
              >
                {text}
              </code>
              <Button
                aria-label={
                  copied === text
                    ? m.account_connect_copied()
                    : m.account_connect_copy({ client })
                }
                onClick={() => copy(text)}
                size="icon-sm"
                variant="ghost"
              >
                {copied === text ? <CheckIcon /> : <CopyIcon />}
              </Button>
            </div>
          </li>
        ))}
      </ul>
      <p aria-live="polite" className="sr-only">
        {copied
          ? m.account_connect_copied_for({
              client: clients.find(([, , text]) => text === copied)?.[0] ?? "",
            })
          : null}
      </p>
    </SettingsCard>
  );
}

function setupPrompt(mcpUrl: string) {
  return `Connect yourself to my Rechop store through its MCP server: ${mcpUrl}

1. Add it as a remote HTTP MCP server named "rechop", with the command for the tool you run in:
   - Claude Code: claude mcp add --transport http rechop ${mcpUrl}
   - Codex: codex mcp add rechop --url ${mcpUrl}
   - Any other MCP client: add that URL to its MCP configuration.
2. Sign in with OAuth (no API key needed, I approve access in my browser):
   - Codex: run codex mcp login rechop and wait until I have approved it.
   - Claude Code: tell me to run /mcp, pick "rechop" and choose Authenticate (restart Claude Code first if it is not listed).
3. Once connected, list the Rechop tools you can use and wait for my instructions.`;
}
