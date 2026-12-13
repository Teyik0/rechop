import { Button, buttonVariants } from "@rechop/ui/components/button";
import { CheckIcon, CopyIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { SettingsCard } from "../../../../components/settings-card";

export function ConnectCard({ mcpUrl }: { mcpUrl: string }) {
  const [copied, setCopied] = useState<string>();
  const clients = [
    [
      "Claude Code or Codex",
      "Paste this prompt, it sets itself up",
      setupPrompt(mcpUrl),
    ],
    ["Claude", "Customize → Connectors → Add custom connector", mcpUrl],
    [
      "Claude Code",
      "Then run /mcp to sign in",
      `claude mcp add --transport http rechop ${mcpUrl}`,
    ],
    [
      "Codex",
      "Signs you in after adding",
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
      toast.error("Couldn’t copy. Select the text to copy it.");
    }
  };

  return (
    <SettingsCard
      className="@3xl/main:col-span-2"
      description="Manage the store from your AI app. You sign in and approve access once; revoke it below in MCP Apps."
      footer={
        <>
          <span>One-click install</span>
          <span className="flex gap-2">
            <a
              className={buttonVariants({
                className: "text-foreground",
                size: "sm",
                variant: "outline",
              })}
              href={cursor}
            >
              Add to Cursor
            </a>
            <a
              className={buttonVariants({
                className: "text-foreground",
                size: "sm",
                variant: "outline",
              })}
              href={vscode}
            >
              Add to VS Code
            </a>
          </span>
        </>
      }
      title="Connect an AI App"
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
                aria-label={copied === text ? "Copied" : `Copy for ${client}`}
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
          ? `Copied for ${clients.find(([, , text]) => text === copied)?.[0]}.`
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
