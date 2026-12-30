import type * as OrganizationModel from "@rechop/server/modules/organizations/model";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@rechop/ui/components/alert-dialog";
import { Badge } from "@rechop/ui/components/badge";
import { Button } from "@rechop/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@rechop/ui/components/dropdown-menu";
import { Input } from "@rechop/ui/components/input";
import {
  ToggleGroup,
  ToggleGroupItem,
} from "@rechop/ui/components/toggle-group";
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

import { SettingsCard } from "../../../../../../components/settings-card";
import { toastProblem } from "../../../../../../components/toaster";
import { api } from "../../../../../../lib/api";
import { formatDate, plural } from "../../../../../../lib/format";
import { m } from "../../../../../../paraglide/messages";
import { scopeLabels } from "../../../account/components/apps-card";

const ACCESS = [
  { value: "mcp:read", label: m.team_access_read },
  { value: "mcp:write", label: m.team_access_write },
] as const;

const EXPIRIES = [7, 30, 90] as const;

const SEGMENTED = "bg-muted rounded-lg p-0.5";
const SEGMENT =
  "data-pressed:bg-background h-7 rounded-md! px-2.5 text-xs data-pressed:shadow-sm";

const historyOf = ({
  createdAt,
  createdBy,
  expiresAt,
  lastRequest,
}: OrganizationModel.apiKeyItem) => {
  const date = formatDate(createdAt);
  return [
    createdBy
      ? m.team_key_created_by({ date, name: createdBy.name })
      : m.team_key_created({ date }),
    expiresAt && m.team_key_expires({ date: formatDate(expiresAt) }),
    lastRequest && m.team_key_used({ date: formatDate(lastRequest) }),
  ]
    .filter(Boolean)
    .join(" · ");
};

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

  const confirmedName = confirming?.apiKey.name ?? m.team_key_unnamed();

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
      toast.success(m.team_key_rolled());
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
      toast.success(m.team_key_deleted());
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
      await navigator.clipboard.writeText(`RECHOP_API_KEY=${key}`);
      setCopied(true);
    } catch {
      toast.error(m.team_key_copy_failed());
    }
  };

  return (
    <SettingsCard
      description={[
        m.team_keys_note({ organization: organizationName }),
        canManage ? "" : m.team_keys_owner(),
      ].join(" ")}
      footer={
        canManage ? (
          <>
            <ToggleGroup
              aria-label={m.team_key_access()}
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
                  {option.label()}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
            <ToggleGroup
              aria-label={m.team_key_expires_after()}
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
                  aria-label={m.team_key_expires_after_days(plural(days))}
                  className={SEGMENT}
                  key={days}
                  value={String(days)}
                >
                  {m.team_key_days(plural(days))}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
            <Input
              aria-label={m.team_key_name()}
              autoComplete="off"
              className="h-8 w-40 flex-1"
              maxLength={32}
              name="api-key-name"
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) =>
                e.key === "Enter" && name.trim() && !pending ? create() : null
              }
              placeholder={m.team_key_placeholder()}
              value={name}
            />
            <Button
              disabled={pending || !name.trim()}
              onClick={create}
              size="sm"
            >
              {m.team_key_create()}
            </Button>
          </>
        ) : null
      }
      title={m.team_keys()}
    >
      {created ? (
        <div className="border-success/30 bg-success/5 mx-4 mb-4 grid min-w-0 grid-cols-1 gap-2 rounded-lg border p-3">
          <p className="text-sm font-medium">{m.team_key_copy_now()}</p>
          <div className="bg-background flex items-center gap-2 rounded-md border py-1 pr-1 pl-2.5">
            <TerminalIcon
              aria-hidden="true"
              className="text-muted-foreground size-3.5 shrink-0"
            />
            <code
              className="min-w-0 flex-1 truncate font-mono text-xs"
              translate="no"
            >
              {`RECHOP_API_KEY=${created}`}
            </code>
            <Button
              aria-label={copied ? m.team_key_copied() : m.team_key_copy()}
              onClick={() => copy(created)}
              size="icon-sm"
              variant="ghost"
            >
              {copied ? <CheckIcon /> : <CopyIcon />}
            </Button>
          </div>
          <p aria-live="polite" className="text-muted-foreground text-xs">
            {copied ? m.team_key_copied_next() : m.team_key_next()}
          </p>
        </div>
      ) : null}
      {apiKeys.length === 0 ? (
        <p className="text-muted-foreground border-t px-4 py-3 text-sm">
          {m.team_keys_none()}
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
                      {scopeLabels[scope]?.() ?? scope}
                    </Badge>
                  ))}
                  <span
                    className="text-muted-foreground text-xs"
                    suppressHydrationWarning
                  >
                    {historyOf(apiKey)}
                  </span>
                </span>
              </div>
              {canManage ? (
                <DropdownMenu>
                  <DropdownMenuTrigger
                    render={
                      <Button
                        aria-label={m.team_key_actions({
                          name: apiKey.name ?? m.team_key_unnamed(),
                        })}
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
                      {m.team_key_roll()}
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      onClick={() =>
                        setConfirming({ action: "delete", apiKey })
                      }
                      variant="destructive"
                    >
                      <Trash2Icon />
                      {m.common_delete()}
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
              {confirming?.action === "roll"
                ? m.team_key_roll_title({ name: confirmedName })
                : m.common_delete_title({ name: confirmedName })}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirming?.action === "roll"
                ? m.team_key_roll_detail()
                : m.team_key_delete_detail()}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{m.common_cancel()}</AlertDialogCancel>
            <AlertDialogAction
              disabled={pending}
              onClick={() =>
                confirming?.action === "roll"
                  ? roll(confirming.apiKey)
                  : confirming && remove(confirming.apiKey)
              }
              variant="destructive"
            >
              {confirming?.action === "roll"
                ? m.team_key_roll_action()
                : m.team_key_delete_action()}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </SettingsCard>
  );
}
