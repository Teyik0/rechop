import { Button } from "@rechop/ui/components/button";
import { Checkbox } from "@rechop/ui/components/checkbox";
import { Input } from "@rechop/ui/components/input";
import { Label } from "@rechop/ui/components/label";
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { SettingsCard } from "../../../../../components/settings-card";
import { authClient } from "../../../../../lib/api";
import { pageUrl } from "../../../../../lib/links";
import { m } from "../../../../../paraglide/messages";

export function PasswordCard({
  email,
  hasPassword,
}: {
  email: string;
  hasPassword: boolean;
}) {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [revokeOtherSessions, setRevokeOtherSessions] = useState(true);
  const [pending, startTransition] = useTransition();

  const sendLink = () =>
    startTransition(async () => {
      const { error } = await authClient.requestPasswordReset({
        email,
        redirectTo: pageUrl("/reset-password"),
      });
      if (error) {
        toast.error(error.message ?? m.account_link_failed());
        return;
      }
      toast.success(m.account_link_sent({ email }));
    });

  if (!hasPassword) {
    return (
      <SettingsCard
        description={m.account_password_none_hint()}
        footer={
          <>
            <span>{m.account_password_leaked()}</span>
            <Button disabled={pending} onClick={sendLink} size="sm">
              {m.account_password_email_link()}
            </Button>
          </>
        }
        title={m.account_password()}
      />
    );
  }

  return (
    <SettingsCard
      description={m.account_password_hint()}
      footer={
        <>
          <Button
            className="text-muted-foreground h-auto p-0 text-xs"
            disabled={pending}
            onClick={sendLink}
            variant="link"
          >
            {m.account_password_forgot()}
          </Button>
          <Button
            disabled={pending || !currentPassword || newPassword.length < 8}
            onClick={() =>
              startTransition(async () => {
                const { error } = await authClient.changePassword({
                  currentPassword,
                  newPassword,
                  revokeOtherSessions,
                });
                if (error) {
                  toast.error(error.message ?? m.account_password_failed());
                  return;
                }
                toast.success(m.account_password_updated());
                setCurrentPassword("");
                setNewPassword("");
              })
            }
            size="sm"
          >
            {m.account_password_update()}
          </Button>
        </>
      }
      title={m.account_password()}
    >
      <div className="grid gap-3 px-4 pb-4">
        <div className="grid gap-2">
          <Label htmlFor="current-password">
            {m.account_password_current()}
          </Label>
          <Input
            autoComplete="current-password"
            id="current-password"
            onChange={(e) => setCurrentPassword(e.target.value)}
            type="password"
            value={currentPassword}
          />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="new-password">{m.account_password_new()}</Label>
          <Input
            autoComplete="new-password"
            id="new-password"
            minLength={8}
            onChange={(e) => setNewPassword(e.target.value)}
            type="password"
            value={newPassword}
          />
        </div>
        <Label className="font-normal">
          <Checkbox
            checked={revokeOtherSessions}
            onCheckedChange={setRevokeOtherSessions}
          />
          {m.account_password_sign_out()}
        </Label>
      </div>
    </SettingsCard>
  );
}
