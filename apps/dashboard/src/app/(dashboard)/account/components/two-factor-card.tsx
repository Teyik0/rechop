import { Badge } from "@spice-world/ui/components/badge";
import { Button } from "@spice-world/ui/components/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@spice-world/ui/components/dialog";
import { Input } from "@spice-world/ui/components/input";
import { Label } from "@spice-world/ui/components/label";
import { useRouter } from "@teyik0/furin/link";
import { CopyIcon, ShieldCheckIcon } from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { encode } from "uqr";

import { SettingsCard } from "../../../../components/settings-card";
import { authClient } from "../../../../lib/api";

function QrCode({ value }: { value: string }) {
  const { data } = encode(value, { border: 1 });
  return (
    <svg
      aria-label="QR code to scan with your authenticator app"
      className="size-44 rounded-lg bg-white text-black"
      role="img"
      viewBox={`0 0 ${data.length} ${data.length}`}
    >
      <path
        d={data
          .flatMap((row, y) =>
            row.map((on, x) => (on ? `M${x} ${y}h1v1h-1z` : "")),
          )
          .join("")}
        fill="currentColor"
      />
    </svg>
  );
}

function PasswordField({
  onChange,
  value,
}: {
  onChange: (value: string) => void;
  value: string;
}) {
  return (
    <div className="grid gap-2">
      <Label htmlFor="two-factor-password">Password</Label>
      <Input
        autoComplete="current-password"
        id="two-factor-password"
        onChange={(e) => onChange(e.target.value)}
        type="password"
        value={value}
      />
    </div>
  );
}

function BackupCodes({ codes }: { codes: string[] }) {
  return (
    <ul className="bg-muted grid grid-cols-2 gap-2 rounded-lg p-4 font-mono text-sm">
      {codes.map((code) => (
        <li key={code}>{code}</li>
      ))}
    </ul>
  );
}

function CopyCodes({ codes }: { codes: string[] }) {
  return (
    <Button
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(codes.join("\n"));
          toast.success("Backup codes copied.");
        } catch {
          toast.error("Couldn’t copy. Select the codes to copy them.");
        }
      }}
      variant="outline"
    >
      <CopyIcon data-icon="inline-start" />
      Copy Codes
    </Button>
  );
}

function NewBackupCodes({ hasPassword }: { hasPassword: boolean }) {
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [codes, setCodes] = useState<string[]>([]);
  const shown = codes.length > 0;
  const [pending, startTransition] = useTransition();
  return (
    <Dialog
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) {
          setPassword("");
          setCodes([]);
        }
      }}
      open={open}
    >
      <DialogTrigger render={<Button size="sm" variant="outline" />}>
        New Backup Codes
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {shown
              ? "Save your new backup codes"
              : "Replace your backup codes?"}
          </DialogTitle>
          <DialogDescription>
            {shown
              ? "Your old codes no longer work. Keep these somewhere safe: they won’t be shown again."
              : "Your current backup codes will stop working."}
          </DialogDescription>
        </DialogHeader>
        {shown ? <BackupCodes codes={codes} /> : null}
        {!shown && hasPassword ? (
          <PasswordField onChange={setPassword} value={password} />
        ) : null}
        <DialogFooter>
          {shown ? (
            <>
              <CopyCodes codes={codes} />
              <DialogClose render={<Button />}>Done</DialogClose>
            </>
          ) : (
            <>
              <DialogClose render={<Button variant="outline" />}>
                Cancel
              </DialogClose>
              <Button
                disabled={pending || (hasPassword && !password)}
                onClick={() =>
                  startTransition(async () => {
                    const { data, error } =
                      await authClient.twoFactor.generateBackupCodes({
                        password: hasPassword ? password : undefined,
                      });
                    if (error) {
                      toast.error(
                        error.message ?? "Couldn’t create new backup codes.",
                      );
                      return;
                    }
                    setCodes(data.backupCodes);
                  })
                }
              >
                Replace Codes
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function EnableTwoFactor({ hasPassword }: { hasPassword: boolean }) {
  const { refresh } = useRouter();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [setup, setSetup] = useState<{
    backupCodes: string[];
    totpURI: string;
  }>();
  const [code, setCode] = useState("");
  const [verified, setVerified] = useState(false);
  const [pending, startTransition] = useTransition();
  const secret = setup && new URL(setup.totpURI).searchParams.get("secret");

  return (
    <Dialog
      onOpenChange={(next) => {
        setOpen(next);
        if (!next && verified) {
          refresh();
        }
        if (!next) {
          setPassword("");
          setSetup(undefined);
          setCode("");
          setVerified(false);
        }
      }}
      open={open}
    >
      <DialogTrigger render={<Button size="sm" />}>Set Up</DialogTrigger>
      <DialogContent>
        {verified && setup ? (
          <>
            <DialogHeader>
              <DialogTitle>Save your backup codes</DialogTitle>
              <DialogDescription>
                Each code works once if you lose access to your authenticator
                app. Keep them somewhere safe: they won’t be shown again.
              </DialogDescription>
            </DialogHeader>
            <BackupCodes codes={setup.backupCodes} />
            <DialogFooter>
              <CopyCodes codes={setup.backupCodes} />
              <Button
                onClick={async () => {
                  setOpen(false);
                  await refresh();
                }}
              >
                Done
              </Button>
            </DialogFooter>
          </>
        ) : null}
        {setup && !verified ? (
          <>
            <DialogHeader>
              <DialogTitle>Scan with your authenticator app</DialogTitle>
              <DialogDescription>
                Then enter the 6-digit code it shows to finish.
              </DialogDescription>
            </DialogHeader>
            <div className="flex flex-col items-center gap-3">
              <QrCode value={setup.totpURI} />
              <p className="text-muted-foreground text-center text-xs">
                Can’t scan? Enter this key instead:
                <code className="text-foreground mt-1 block font-mono text-sm break-all">
                  {secret}
                </code>
              </p>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="two-factor-code">Code</Label>
              <Input
                autoComplete="one-time-code"
                className="text-center font-mono text-lg tracking-[0.5em]"
                id="two-factor-code"
                inputMode="numeric"
                maxLength={6}
                onChange={(e) => setCode(e.target.value)}
                placeholder="000000"
                value={code}
              />
            </div>
            <DialogFooter>
              <DialogClose render={<Button variant="outline" />}>
                Cancel
              </DialogClose>
              <Button
                disabled={pending || code.length !== 6}
                onClick={() =>
                  startTransition(async () => {
                    const { error } = await authClient.twoFactor.verifyTotp({
                      code,
                    });
                    if (error) {
                      toast.error(error.message ?? "This code is invalid.");
                      return;
                    }
                    setVerified(true);
                  })
                }
              >
                Verify
              </Button>
            </DialogFooter>
          </>
        ) : null}
        {setup ? null : (
          <>
            <DialogHeader>
              <DialogTitle>Set up two-factor authentication</DialogTitle>
              <DialogDescription>
                {hasPassword
                  ? "Confirm your password to continue."
                  : "You’ll scan a QR code with an authenticator app."}
              </DialogDescription>
            </DialogHeader>
            {hasPassword ? (
              <PasswordField onChange={setPassword} value={password} />
            ) : null}
            <DialogFooter>
              <DialogClose render={<Button variant="outline" />}>
                Cancel
              </DialogClose>
              <Button
                disabled={pending || (hasPassword && !password)}
                onClick={() =>
                  startTransition(async () => {
                    const { data, error } = await authClient.twoFactor.enable({
                      password: hasPassword ? password : undefined,
                    });
                    if (error) {
                      toast.error(
                        error.message ?? "Couldn’t set up two-factor.",
                      );
                      return;
                    }
                    if (data.method === "totp") {
                      setSetup(data);
                    }
                  })
                }
              >
                Continue
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function TwoFactorCard({
  enabled,
  hasPassword,
}: {
  enabled: boolean;
  hasPassword: boolean;
}) {
  return (
    <SettingsCard
      action={
        <Badge
          className={`rounded-md ${enabled ? "bg-success/10 text-success dark:bg-success/20" : ""}`}
          variant={enabled ? "default" : "secondary"}
        >
          {enabled ? "On" : "Off"}
        </Badge>
      }
      description="Required for admins. Signing in with your password also asks for a code from your authenticator app."
      footer={
        enabled ? (
          <>
            <span>Lost your phone? Use a backup code.</span>
            <NewBackupCodes hasPassword={hasPassword} />
          </>
        ) : (
          <>
            <span>Works with 1Password, Google Authenticator…</span>
            <EnableTwoFactor hasPassword={hasPassword} />
          </>
        )
      }
      title="Two-Factor Authentication"
    >
      <div className="flex items-center gap-3 px-4 pb-4">
        <span className="bg-muted text-muted-foreground grid size-8 shrink-0 place-items-center rounded-lg">
          <ShieldCheckIcon className="size-4" />
        </span>
        <div className="grid text-sm">
          <span className="font-medium">Authenticator app</span>
          <span className="text-muted-foreground text-xs">
            {enabled ? "Codes required at sign-in" : "Not set up yet"}
          </span>
        </div>
      </div>
    </SettingsCard>
  );
}
