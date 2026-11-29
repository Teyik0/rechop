import { Button } from "@spice-world/ui/components/button";
import { Checkbox } from "@spice-world/ui/components/checkbox";
import { Input } from "@spice-world/ui/components/input";
import { Label } from "@spice-world/ui/components/label";
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { SettingsCard } from "../../../../components/settings-card";
import { authClient } from "../../../../lib/api";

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
        redirectTo: `${window.location.origin}/reset-password`,
      });
      if (error) {
        toast.error(error.message ?? "Couldn’t send the link.");
        return;
      }
      toast.success(`We emailed ${email} a link.`);
    });

  if (!hasPassword) {
    return (
      <SettingsCard
        description="You sign in without a password. We can email you a link to set one."
        footer={
          <>
            <span>Leaked passwords are refused.</span>
            <Button disabled={pending} onClick={sendLink} size="sm">
              Email Me a Link
            </Button>
          </>
        }
        title="Password"
      />
    );
  }

  return (
    <SettingsCard
      description="At least 8 characters. Leaked passwords are refused."
      footer={
        <>
          <Button
            className="text-muted-foreground h-auto p-0 text-xs"
            disabled={pending}
            onClick={sendLink}
            variant="link"
          >
            Forgot it? Email me a reset link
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
                  toast.error(
                    error.message ?? "Couldn’t change your password.",
                  );
                  return;
                }
                toast.success("Password updated.");
                setCurrentPassword("");
                setNewPassword("");
              })
            }
            size="sm"
          >
            Update
          </Button>
        </>
      }
      title="Password"
    >
      <div className="grid gap-3 px-4 pb-4">
        <div className="grid gap-2">
          <Label htmlFor="current-password">Current password</Label>
          <Input
            autoComplete="current-password"
            id="current-password"
            onChange={(e) => setCurrentPassword(e.target.value)}
            type="password"
            value={currentPassword}
          />
        </div>
        <div className="grid gap-2">
          <Label htmlFor="new-password">New password</Label>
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
          Sign out of my other sessions
        </Label>
      </div>
    </SettingsCard>
  );
}
