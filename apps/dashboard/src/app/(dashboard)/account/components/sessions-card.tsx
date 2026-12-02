import type * as UserModel from "@spice-world/server/modules/users/model";
import { Badge } from "@spice-world/ui/components/badge";
import { Button } from "@spice-world/ui/components/button";
import { device, MOBILE } from "@spice-world/ui/lib/device";
import { useRouter } from "@teyik0/furin/link";
import { MonitorIcon, SmartphoneIcon } from "lucide-react";
import { useTransition } from "react";
import { toast } from "sonner";

import { SettingsCard } from "../../../../components/settings-card";
import { toastProblem } from "../../../../components/toaster";
import { api, authClient } from "../../../../lib/api";
import { formatAgo } from "../../../../lib/format";

export type Session = UserModel.sessionItem;

export function SessionsCard({
  current,
  sessions,
}: {
  current: string;
  sessions: Session[];
}) {
  const { refresh } = useRouter();
  const [pending, startTransition] = useTransition();
  const ordered = sessions.toSorted(
    (a, b) =>
      Number(b.id === current) - Number(a.id === current) ||
      new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime(),
  );
  return (
    <SettingsCard
      action={
        sessions.length > 1 ? (
          <Button
            disabled={pending}
            onClick={() =>
              startTransition(async () => {
                const { error } = await authClient.revokeOtherSessions();
                if (error) {
                  toast.error(error.message ?? "Couldn’t sign out.");
                  return;
                }
                toast.success("Signed out of your other sessions.");
                await refresh();
              })
            }
            size="sm"
            variant="outline"
          >
            Sign Out Other Sessions
          </Button>
        ) : null
      }
      className="@3xl/main:col-span-2"
      description="Devices signed in to your account. Sign out of any you don’t recognize."
      title="Active Sessions"
    >
      <ul className="divide-y border-t">
        {ordered.map((session) => {
          const Icon = MOBILE.test(session.userAgent ?? "")
            ? SmartphoneIcon
            : MonitorIcon;
          const isCurrent = session.id === current;
          return (
            <li className="flex items-center gap-3 px-4 py-3" key={session.id}>
              <span className="bg-muted text-muted-foreground grid size-8 shrink-0 place-items-center rounded-lg">
                <Icon className="size-4" />
              </span>
              <div className="grid min-w-0 flex-1 text-sm">
                <span className="flex items-center gap-2 font-medium">
                  {device(session.userAgent)}
                  {isCurrent ? (
                    <Badge className="bg-primary/15 text-foreground rounded-md">
                      This device
                    </Badge>
                  ) : null}
                </span>
                <span
                  className="text-muted-foreground truncate text-xs tabular-nums"
                  suppressHydrationWarning
                >
                  {[
                    session.ipAddress,
                    isCurrent ? "Active now" : formatAgo(session.updatedAt),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </div>
              {isCurrent ? null : (
                <Button
                  disabled={pending}
                  onClick={() =>
                    startTransition(async () => {
                      const { error } = await api.account
                        .sessions({ id: session.id })
                        .delete();
                      if (error) {
                        toastProblem(error.value);
                        return;
                      }
                      toast.success("Signed out.");
                      await refresh();
                    })
                  }
                  size="sm"
                  variant="ghost"
                >
                  Sign Out
                </Button>
              )}
            </li>
          );
        })}
      </ul>
    </SettingsCard>
  );
}
