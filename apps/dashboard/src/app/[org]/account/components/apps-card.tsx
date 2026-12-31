import type * as AccountModel from "@rechop/server/modules/account/model";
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
import { useRouter } from "@teyik0/furin/link";
import { BotIcon } from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { SettingsCard } from "../../../../components/settings-card";
import { toastProblem } from "../../../../components/toaster";
import { api } from "../../../../lib/api";
import { formatAgo } from "../../../../lib/format";
import { m } from "../../../../paraglide/messages";

export const scopeLabels: Partial<Record<string, () => string>> = {
  "catalog:read": m.account_scope_catalog_read,
  "catalog:write": m.account_scope_catalog_write,
  email: m.account_scope_email,
  "gallery:write": m.account_scope_gallery_write,
  "hours:write": m.account_scope_hours_write,
  "mcp:read": m.account_scope_mcp_read,
  "mcp:write": m.account_scope_mcp_write,
  offline_access: m.account_scope_offline_access,
  openid: m.account_scope_openid,
  profile: m.account_scope_profile,
};

export function AppsCard({ apps }: { apps: AccountModel.appItem[] }) {
  const { refresh } = useRouter();
  const [pending, startTransition] = useTransition();
  const [revoking, setRevoking] = useState<AccountModel.appItem | null>(null);

  const revoke = (app: AccountModel.appItem) =>
    startTransition(async () => {
      const { error } = await api.account
        .apps({ clientId: app.clientId })
        .delete();
      if (error) {
        toastProblem(error.value);
        return;
      }
      toast.success(m.account_app_revoked());
      setRevoking(null);
      await refresh();
    });

  return (
    <SettingsCard
      className="@3xl/main:col-span-2"
      description={m.account_apps_hint()}
      title={m.account_apps()}
    >
      {apps.length ? (
        <ul className="divide-y border-t">
          {apps.map((app) => (
            <li
              className="flex items-center gap-3 px-4 py-3"
              key={app.clientId}
            >
              <span className="bg-muted text-muted-foreground grid size-8 shrink-0 place-items-center rounded-lg">
                <BotIcon aria-hidden="true" className="size-4" />
              </span>
              <div className="grid min-w-0 flex-1 gap-1 text-sm">
                <span className="flex items-center gap-2 font-medium">
                  <span className="truncate">
                    {app.name ?? m.account_app_unnamed()}
                  </span>
                  <span className="text-muted-foreground truncate font-mono text-[0.65rem] font-normal">
                    {app.clientId}
                  </span>
                </span>
                <span className="flex flex-wrap items-center gap-1.5">
                  {app.scopes.map((scope) => (
                    <Badge key={scope} variant="secondary">
                      {scopeLabels[scope]?.() ?? scope}
                    </Badge>
                  ))}
                  <span
                    className="text-muted-foreground text-xs"
                    suppressHydrationWarning
                  >
                    {m.account_app_since({ ago: formatAgo(app.createdAt) })}
                  </span>
                </span>
              </div>
              <Button
                disabled={pending}
                onClick={() => setRevoking(app)}
                size="sm"
                variant="ghost"
              >
                {m.account_app_revoke()}
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <div className="border-t px-4 py-8 text-center">
          <BotIcon
            aria-hidden="true"
            className="text-muted-foreground mx-auto mb-2 size-6"
          />
          <p className="text-muted-foreground text-sm">
            {m.account_apps_none()}
          </p>
        </div>
      )}

      <AlertDialog
        onOpenChange={(open) => (open ? null : setRevoking(null))}
        open={revoking !== null}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{m.account_app_revoke_title()}</AlertDialogTitle>
            <AlertDialogDescription>
              {m.account_app_revoke_hint({
                app: revoking?.name ?? m.account_app_this(),
              })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{m.account_app_keep()}</AlertDialogCancel>
            <AlertDialogAction
              disabled={pending}
              onClick={() => revoking && revoke(revoking)}
              variant="destructive"
            >
              {m.account_app_revoke_confirm()}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </SettingsCard>
  );
}
