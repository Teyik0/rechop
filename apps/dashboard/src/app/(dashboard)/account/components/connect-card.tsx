import { Button, buttonVariants } from "@spice-world/ui/components/button";
import { CheckIcon, CopyIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { SettingsCard } from "../../../../components/settings-card";

export function ConnectCard({ mcpUrl }: { mcpUrl: string }) {
  const [copied, setCopied] = useState<string>();
  const clients = [
    ["Claude", "Customize → Connectors → Add custom connector", mcpUrl],
    [
      "Claude Code",
      "Then run /mcp to sign in",
      `claude mcp add --transport http spice-world ${mcpUrl}`,
    ],
    [
      "Codex",
      "Signs you in after adding",
      `codex mcp add spice-world --url ${mcpUrl} && codex mcp login spice-world`,
    ],
  ] as const;
  const cursor = `cursor://anysphere.cursor-deeplink/mcp/install?name=spice-world&config=${btoa(JSON.stringify({ url: mcpUrl }))}`;
  const vscode = `vscode:mcp/install?${encodeURIComponent(JSON.stringify({ name: "spice-world", type: "http", url: mcpUrl }))}`;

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
