import type * as UserModel from "@spice-world/server/modules/users/model";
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
import { useRouter } from "@teyik0/furin/link";
import { BotIcon } from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { SettingsCard } from "../../../../components/settings-card";
import { toastProblem } from "../../../../components/toaster";
import { api } from "../../../../lib/api";
import { formatAgo } from "../../../../lib/format";

export const scopeLabels: Record<string, string> = {
  email: "Email",
  "mcp:read": "Read data",
  "mcp:write": "Write data",
  offline_access: "Offline",
  openid: "Sign in",
  profile: "Profile",
};

export function AppsCard({ apps }: { apps: UserModel.appItem[] }) {
  const { refresh } = useRouter();
  const [pending, startTransition] = useTransition();
  const [revoking, setRevoking] = useState<UserModel.appItem | null>(null);

  const revoke = (app: UserModel.appItem) =>
    startTransition(async () => {
      const { error } = await api.account
        .apps({ clientId: app.clientId })
        .delete();
      if (error) {
        toastProblem(error.value);
        return;
      }
      toast.success("Access revoked.");
      setRevoking(null);
      await refresh();
    });

  return (
    <SettingsCard
      className="@3xl/main:col-span-2"
      description="Apps that can access your Spice World data through MCP. Revoke any you don’t recognize."
      title="MCP Apps"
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
                  <span className="truncate">{app.name ?? "MCP client"}</span>
                  <span className="text-muted-foreground truncate font-mono text-[0.65rem] font-normal">
                    {app.clientId}
                  </span>
                </span>
                <span className="flex flex-wrap items-center gap-1.5">
                  {app.scopes.map((scope) => (
                    <Badge key={scope} variant="secondary">
                      {scopeLabels[scope] ?? scope}
                    </Badge>
                  ))}
                  <span
                    className="text-muted-foreground text-xs"
                    suppressHydrationWarning
                  >
                    Connected {formatAgo(app.createdAt)}
                  </span>
                </span>
              </div>
              <Button
                disabled={pending}
                onClick={() => setRevoking(app)}
                size="sm"
                variant="ghost"
              >
                Revoke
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
            No MCP app has access.
          </p>
        </div>
      )}

      <AlertDialog
        onOpenChange={(open) => (open ? null : setRevoking(null))}
        open={revoking !== null}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Revoke MCP access?</AlertDialogTitle>
            <AlertDialogDescription>
              {revoking?.name ?? "This app"} will lose access to your Spice
              World data immediately.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep Access</AlertDialogCancel>
            <AlertDialogAction
              disabled={pending}
              onClick={() => revoking && revoke(revoking)}
              variant="destructive"
            >
              Revoke Access
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </SettingsCard>
  );
}
