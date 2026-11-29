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
import { CopyIcon } from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { encode } from "uqr";

import { Panel } from "../../../../components/panel";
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
            <ul className="bg-muted grid grid-cols-2 gap-2 rounded-lg p-4 font-mono text-sm">
              {setup.backupCodes.map((backupCode) => (
                <li key={backupCode}>{backupCode}</li>
              ))}
            </ul>
            <DialogFooter>
              <Button
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(
                      setup.backupCodes.join("\n"),
                    );
                    toast.success("Backup codes copied.");
                  } catch {
                    toast.error(
                      "Couldn’t copy. Select the codes to copy them.",
                    );
                  }
                }}
                variant="outline"
              >
                <CopyIcon data-icon="inline-start" />
                Copy Codes
              </Button>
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

function DisableTwoFactor({ hasPassword }: { hasPassword: boolean }) {
  const { refresh } = useRouter();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [pending, startTransition] = useTransition();
  return (
    <Dialog onOpenChange={setOpen} open={open}>
      <DialogTrigger render={<Button size="sm" variant="destructive" />}>
        Turn Off
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Turn off two-factor authentication?</DialogTitle>
          <DialogDescription>
            Signing in with your password will no longer ask for a code.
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
            className="bg-destructive hover:bg-destructive/90 text-white"
            disabled={pending || (hasPassword && !password)}
            onClick={() =>
              startTransition(async () => {
                const { error } = await authClient.twoFactor.disable({
                  password: hasPassword ? password : undefined,
                });
                if (error) {
                  toast.error(error.message ?? "Couldn’t turn off two-factor.");
                  return;
                }
                toast.success("Two-factor authentication is off.");
                setOpen(false);
                await refresh();
              })
            }
          >
            Turn Off
          </Button>
        </DialogFooter>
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
    <Panel
      action={
        <Badge
          className={`ml-auto rounded-md ${enabled ? "bg-success/10 text-success dark:bg-success/20" : ""}`}
          variant={enabled ? "default" : "secondary"}
        >
          {enabled ? "On" : "Off"}
        </Badge>
      }
      title="Two-Factor Authentication"
    >
      <div className="flex items-center justify-between gap-4 p-4">
        <p className="text-muted-foreground text-sm">
          {enabled
            ? "Signing in with your password also asks for a code from your authenticator app."
            : "Ask for a code from an authenticator app (1Password, Google Authenticator…) when you sign in with your password."}
        </p>
        {enabled ? (
          <DisableTwoFactor hasPassword={hasPassword} />
        ) : (
          <EnableTwoFactor hasPassword={hasPassword} />
        )}
      </div>
    </Panel>
  );
}
