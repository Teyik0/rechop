import { Badge } from "@rechop/ui/components/badge";
import { Button } from "@rechop/ui/components/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@rechop/ui/components/dialog";
import { Input } from "@rechop/ui/components/input";
import { Label } from "@rechop/ui/components/label";
import { useRouter } from "@teyik0/furin/link";
import { CopyIcon, ShieldCheckIcon } from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { encode } from "uqr";

import { SettingsCard } from "../../../../../components/settings-card";
import { authClient } from "../../../../../lib/api";
import { m } from "../../../../../paraglide/messages";

function QrCode({ value }: { value: string }) {
  const { data } = encode(value, { border: 1 });
  return (
    <svg
      aria-label={m.account_setup_qr()}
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
      <Label htmlFor="two-factor-password">{m.account_password()}</Label>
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
          toast.success(m.account_codes_copied());
        } catch {
          toast.error(m.account_codes_copy_failed());
        }
      }}
      variant="outline"
    >
      <CopyIcon data-icon="inline-start" />
      {m.account_codes_copy()}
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
        {m.account_codes_new()}
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {shown
              ? m.account_codes_saved_new()
              : m.account_codes_replace_title()}
          </DialogTitle>
          <DialogDescription>
            {shown
              ? m.account_codes_saved_new_hint()
              : m.account_codes_replace_hint()}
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
              <DialogClose render={<Button />}>{m.account_done()}</DialogClose>
            </>
          ) : (
            <>
              <DialogClose render={<Button variant="outline" />}>
                {m.common_cancel()}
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
                      toast.error(error.message ?? m.account_codes_failed());
                      return;
                    }
                    setCodes(data.backupCodes);
                  })
                }
              >
                {m.account_codes_replace()}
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
      <DialogTrigger render={<Button size="sm" />}>
        {m.account_setup()}
      </DialogTrigger>
      <DialogContent>
        {verified && setup ? (
          <>
            <DialogHeader>
              <DialogTitle>{m.account_codes_save()}</DialogTitle>
              <DialogDescription>
                {m.account_codes_save_hint()}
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
                {m.account_done()}
              </Button>
            </DialogFooter>
          </>
        ) : null}
        {setup && !verified ? (
          <>
            <DialogHeader>
              <DialogTitle>{m.account_setup_scan()}</DialogTitle>
              <DialogDescription>
                {m.account_setup_scan_hint()}
              </DialogDescription>
            </DialogHeader>
            <div className="flex flex-col items-center gap-3">
              <QrCode value={setup.totpURI} />
              <p className="text-muted-foreground text-center text-xs">
                {m.account_setup_key()}
                <code className="text-foreground mt-1 block font-mono text-sm break-all">
                  {secret}
                </code>
              </p>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="two-factor-code">{m.account_setup_code()}</Label>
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
                {m.common_cancel()}
              </DialogClose>
              <Button
                disabled={pending || code.length !== 6}
                onClick={() =>
                  startTransition(async () => {
                    const { error } = await authClient.twoFactor.verifyTotp({
                      code,
                    });
                    if (error) {
                      toast.error(
                        error.message ?? m.account_setup_code_invalid(),
                      );
                      return;
                    }
                    setVerified(true);
                  })
                }
              >
                {m.account_setup_verify()}
              </Button>
            </DialogFooter>
          </>
        ) : null}
        {setup ? null : (
          <>
            <DialogHeader>
              <DialogTitle>{m.account_setup_heading()}</DialogTitle>
              <DialogDescription>
                {hasPassword
                  ? m.account_setup_password()
                  : m.account_setup_no_password()}
              </DialogDescription>
            </DialogHeader>
            {hasPassword ? (
              <PasswordField onChange={setPassword} value={password} />
            ) : null}
            <DialogFooter>
              <DialogClose render={<Button variant="outline" />}>
                {m.common_cancel()}
              </DialogClose>
              <Button
                disabled={pending || (hasPassword && !password)}
                onClick={() =>
                  startTransition(async () => {
                    const { data, error } = await authClient.twoFactor.enable({
                      password: hasPassword ? password : undefined,
                    });
                    if (error) {
                      toast.error(error.message ?? m.account_setup_failed());
                      return;
                    }
                    if (data.method === "totp") {
                      setSetup(data);
                    }
                  })
                }
              >
                {m.account_continue()}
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
          {enabled ? m.account_two_factor_on() : m.account_two_factor_off()}
        </Badge>
      }
      description={m.account_two_factor_hint()}
      footer={
        enabled ? (
          <>
            <span>{m.account_two_factor_lost()}</span>
            <NewBackupCodes hasPassword={hasPassword} />
          </>
        ) : (
          <>
            <span>{m.account_two_factor_apps()}</span>
            <EnableTwoFactor hasPassword={hasPassword} />
          </>
        )
      }
      title={m.account_two_factor()}
    >
      <div className="flex items-center gap-3 px-4 pb-4">
        <span className="bg-muted text-muted-foreground grid size-8 shrink-0 place-items-center rounded-lg">
          <ShieldCheckIcon className="size-4" />
        </span>
        <div className="grid text-sm">
          <span className="font-medium">{m.account_two_factor_app()}</span>
          <span className="text-muted-foreground text-xs">
            {enabled
              ? m.account_two_factor_app_on()
              : m.account_two_factor_app_off()}
          </span>
        </div>
      </div>
    </SettingsCard>
  );
}
