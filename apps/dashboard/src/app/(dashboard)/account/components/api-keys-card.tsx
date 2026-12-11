import type * as OrganizationModel from "@spice-world/server/modules/organizations/model";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@spice-world/ui/components/alert-dialog";
import { Badge } from "@spice-world/ui/components/badge";
import { Button } from "@spice-world/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@spice-world/ui/components/dropdown-menu";
import { Input } from "@spice-world/ui/components/input";
import {
  ToggleGroup,
  ToggleGroupItem,
} from "@spice-world/ui/components/toggle-group";
import { useRouter } from "@teyik0/furin/link";
import {
  CheckIcon,
  CopyIcon,
  EllipsisIcon,
  KeySquareIcon,
  RefreshCwIcon,
  TerminalIcon,
  Trash2Icon,
} from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { SettingsCard } from "../../../../components/settings-card";
import { toastProblem } from "../../../../components/toaster";
import { api } from "../../../../lib/api";
import { formatDate } from "../../../../lib/format";
import { scopeLabels } from "./apps-card";

const ACCESS = [
  { value: "mcp:read", label: "Read only" },
  { value: "mcp:write", label: "Read & write" },
] as const;

const EXPIRIES = [7, 30, 90] as const;

const SEGMENTED = "bg-muted rounded-lg p-0.5";
const SEGMENT =
  "data-pressed:bg-background h-7 rounded-md! px-2.5 text-xs data-pressed:shadow-sm";

export function ApiKeysCard({
  apiKeys,
  canManage,
  organizationName,
}: {
  apiKeys: OrganizationModel.apiKeyItem[];
  canManage: boolean;
  organizationName: string;
}) {
  const { refresh } = useRouter();
  const [name, setName] = useState("");
  const [access, setAccess] =
    useState<(typeof ACCESS)[number]["value"]>("mcp:read");
  const [expiresInDays, setExpiresInDays] =
    useState<(typeof EXPIRIES)[number]>(30);
  const [created, setCreated] = useState<string>();
  const [copied, setCopied] = useState(false);
  const [pending, startTransition] = useTransition();
  const [confirming, setConfirming] = useState<{
    action: "delete" | "roll";
    apiKey: OrganizationModel.apiKeyItem;
  } | null>(null);

  const show = (key: string) => {
    setCreated(key);
    setCopied(false);
  };

  const roll = (apiKey: OrganizationModel.apiKeyItem) =>
    startTransition(async () => {
      const { data, error } = await api.organization["api-keys"]({
        id: apiKey.id,
      }).roll.post();
      if (error) {
        toastProblem(error.value);
        return;
      }
      show(data.key);
      setConfirming(null);
      toast.success("API key rolled.");
      await refresh();
    });

  const remove = (apiKey: OrganizationModel.apiKeyItem) =>
    startTransition(async () => {
      const { error } = await api.organization["api-keys"]({
        id: apiKey.id,
      }).delete();
      if (error) {
        toastProblem(error.value);
        return;
      }
      setCreated(undefined);
      setConfirming(null);
      toast.success("API key deleted.");
      await refresh();
    });

  const create = () =>
    startTransition(async () => {
      const { data, error } = await api.organization["api-keys"].post({
        name: name.trim(),
        scopes: [access],
        expiresInDays,
      });
      if (error) {
        toastProblem(error.value);
        return;
      }
      show(data.key);
      setName("");
      await refresh();
    });

  const copy = async (key: string) => {
    try {
      await navigator.clipboard.writeText(`SPICE_WORLD_API_KEY=${key}`);
      setCopied(true);
    } catch {
      toast.error("Couldn’t copy. Select the key to copy it.");
    }
  };

  return (
    <SettingsCard
      className="@3xl/main:col-span-2"
      description={`Lets an agent with a shell, such as Claude Code, call the API for ${organizationName} as you. A read-only key can only look things up; a read & write key can also upload images and create or edit products and categories. A key stops working if you leave the organization.${canManage ? "" : " Only owners and admins can create, roll or delete keys."}`}
      footer={
        canManage ? (
          <>
            <ToggleGroup
              aria-label="Access"
              className={SEGMENTED}
              onValueChange={([next]) => {
                const scope = ACCESS.find((option) => option.value === next);
                if (scope) {
                  setAccess(scope.value);
                }
              }}
              size="sm"
              spacing={0}
              value={[access]}
            >
              {ACCESS.map((option) => (
                <ToggleGroupItem
                  className={SEGMENT}
                  key={option.value}
                  value={option.value}
                >
                  {option.label}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
            <ToggleGroup
              aria-label="Expires after"
              className={SEGMENTED}
              onValueChange={([next]) => {
                const days = EXPIRIES.find((option) => String(option) === next);
                if (days) {
                  setExpiresInDays(days);
                }
              }}
              size="sm"
              spacing={0}
              value={[String(expiresInDays)]}
            >
              {EXPIRIES.map((days) => (
                <ToggleGroupItem
                  aria-label={`Expires after ${days} days`}
                  className={SEGMENT}
                  key={days}
                  value={String(days)}
                >
                  {days} days
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
            <Input
              aria-label="Key name"
              autoComplete="off"
              className="h-8 w-40 flex-1"
              maxLength={32}
              name="api-key-name"
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) =>
                e.key === "Enter" && name.trim() && !pending ? create() : null
              }
              placeholder="Claude Code…"
              value={name}
            />
            <Button
              disabled={pending || !name.trim()}
              onClick={create}
              size="sm"
            >
              Create Key
            </Button>
          </>
        ) : null
      }
      title="API Keys"
    >
      {created ? (
        <div className="border-success/30 bg-success/5 mx-4 mb-4 grid min-w-0 grid-cols-1 gap-2 rounded-lg border p-3">
          <p className="text-sm font-medium">
            Copy this key now. It won’t be shown again.
          </p>
          <div className="bg-background flex items-center gap-2 rounded-md border py-1 pr-1 pl-2.5">
            <TerminalIcon
              aria-hidden="true"
              className="text-muted-foreground size-3.5 shrink-0"
            />
            <code
              className="min-w-0 flex-1 truncate font-mono text-xs"
              translate="no"
            >
              SPICE_WORLD_API_KEY={created}
            </code>
            <Button
              aria-label={copied ? "Copied" : "Copy key"}
              onClick={() => copy(created)}
              size="icon-sm"
              variant="ghost"
            >
              {copied ? <CheckIcon /> : <CopyIcon />}
            </Button>
          </div>
          <p aria-live="polite" className="text-muted-foreground text-xs">
            {copied
              ? "Copied. Add it to your agent’s environment."
              : "Add it to your agent’s environment."}
          </p>
        </div>
      ) : null}
      {apiKeys.length === 0 ? (
        <p className="text-muted-foreground border-t px-4 py-3 text-sm">
          No API key yet.
        </p>
      ) : (
        <ul className="divide-y border-t">
          {apiKeys.map((apiKey) => (
            <li className="flex items-center gap-3 px-4 py-3" key={apiKey.id}>
              <span className="bg-muted text-muted-foreground grid size-8 shrink-0 place-items-center rounded-lg">
                <KeySquareIcon aria-hidden="true" className="size-4" />
              </span>
              <div className="grid min-w-0 flex-1 gap-1 text-sm">
                <span className="flex items-center gap-2 font-medium">
                  <span className="truncate">{apiKey.name}</span>
                  <span
                    className="text-muted-foreground font-mono text-[0.65rem] font-normal"
                    translate="no"
                  >
                    {apiKey.start}…
                  </span>
                </span>
                <span className="flex flex-wrap items-center gap-1.5">
                  {apiKey.scopes.map((scope) => (
                    <Badge key={scope} variant="secondary">
                      {scopeLabels[scope] ?? scope}
                    </Badge>
                  ))}
                  <span
                    className="text-muted-foreground text-xs"
                    suppressHydrationWarning
                  >
                    Created {formatDate(apiKey.createdAt)}
                    {apiKey.createdBy ? ` by ${apiKey.createdBy.name}` : null}
                    {apiKey.expiresAt
                      ? ` · Expires ${formatDate(apiKey.expiresAt)}`
                      : null}
                    {apiKey.lastRequest
                      ? ` · Last used ${formatDate(apiKey.lastRequest)}`
                      : null}
                  </span>
                </span>
              </div>
              {canManage ? (
                <DropdownMenu>
                  <DropdownMenuTrigger
                    render={
                      <Button
                        aria-label={`Actions for ${apiKey.name}`}
                        disabled={pending}
                        size="icon-sm"
                        variant="ghost"
                      />
                    }
                  >
                    <EllipsisIcon />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="min-w-32">
                    <DropdownMenuItem
                      disabled={
                        apiKey.expiresAt !== null &&
                        new Date(apiKey.expiresAt) <= new Date()
                      }
                      onClick={() => setConfirming({ action: "roll", apiKey })}
                    >
                      <RefreshCwIcon />
                      Roll
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      onClick={() =>
                        setConfirming({ action: "delete", apiKey })
                      }
                      variant="destructive"
                    >
                      <Trash2Icon />
                      Delete
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              ) : null}
            </li>
          ))}
        </ul>
      )}

      <AlertDialog
        onOpenChange={(open) => (open ? null : setConfirming(null))}
        open={confirming !== null}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirming?.action === "roll" ? "Roll" : "Delete"}{" "}
              {confirming?.apiKey.name}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirming?.action === "roll"
                ? "A new value replaces the current one right away. Agents using the current value lose access until you give them the new one."
                : "Agents using it will lose access immediately."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={pending}
              onClick={() =>
                confirming?.action === "roll"
                  ? roll(confirming.apiKey)
                  : confirming && remove(confirming.apiKey)
              }
              variant="destructive"
            >
              {confirming?.action === "roll" ? "Roll Key" : "Delete Key"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </SettingsCard>
  );
}
