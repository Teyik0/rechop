import { ParaglideMessage } from "@inlang/paraglide-js-react";
import { Badge } from "@rechop/ui/components/badge";
import { Button } from "@rechop/ui/components/button";
import { Input } from "@rechop/ui/components/input";
import { useRouter } from "@teyik0/furin/link";
import { BadgeCheckIcon, LockIcon, MailIcon } from "lucide-react";
import type { ReactNode } from "react";
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { SettingsCard } from "../../../../../components/settings-card";
import { authClient } from "../../../../../lib/api";
import { formatDate } from "../../../../../lib/format";
import { organizationPage, pageUrl } from "../../../../../lib/links";
import { useOrganization } from "../../../../../lib/organization";
import { m } from "../../../../../paraglide/messages";

export type Account = NonNullable<
  Awaited<ReturnType<typeof authClient.listAccounts>>["data"]
>[number];

const ON = "bg-success/10 text-success dark:bg-success/20 rounded-md";

export function NameCard({ name }: { name: string }) {
  const { refresh } = useRouter();
  const [value, setValue] = useState(name);
  const [pending, startTransition] = useTransition();
  return (
    <SettingsCard
      description={m.account_name_hint()}
      footer={
        <>
          <span>{m.account_name_applies()}</span>
          <Button
            disabled={pending || !value.trim() || value.trim() === name}
            onClick={() =>
              startTransition(async () => {
                const { error } = await authClient.updateUser({
                  name: value.trim(),
                });
                if (error) {
                  toast.error(error.message ?? m.account_name_failed());
                  return;
                }
                toast.success(m.account_name_saved());
                await refresh();
              })
            }
            size="sm"
          >
            {m.common_save()}
          </Button>
        </>
      }
      title={m.account_name()}
    >
      <div className="px-4 pb-4">
        <Input
          aria-label={m.account_name()}
          autoComplete="name"
          onChange={(e) => setValue(e.target.value)}
          value={value}
        />
      </div>
    </SettingsCard>
  );
}

export function EmailCard({
  email,
  verified,
}: {
  email: string;
  verified: boolean;
}) {
  const organization = useOrganization();
  const [newEmail, setNewEmail] = useState("");
  const [sentTo, setSentTo] = useState<string>();
  const [pending, startTransition] = useTransition();
  return (
    <SettingsCard
      action={
        verified ? (
          <Badge className={ON}>
            <BadgeCheckIcon />
            {m.account_email_verified()}
          </Badge>
        ) : (
          <Badge className="bg-warning/10 text-warning dark:bg-warning/20 rounded-md">
            {m.account_email_unverified()}
          </Badge>
        )
      }
      description={<span className="break-all">{email}</span>}
      footer={
        <>
          <span>{m.account_email_confirm()}</span>
          <Button
            disabled={pending || !newEmail}
            onClick={() =>
              startTransition(async () => {
                const { error } = await authClient.changeEmail({
                  newEmail,
                  callbackURL: pageUrl(
                    organizationPage(organization, "/account"),
                  ),
                });
                if (error) {
                  toast.error(error.message ?? m.account_email_failed());
                  return;
                }
                setSentTo(newEmail);
                setNewEmail("");
              })
            }
            size="sm"
          >
            {m.account_email_change()}
          </Button>
        </>
      }
      title={m.account_email()}
    >
      <div className="flex flex-col gap-3 px-4 pb-4">
        <Input
          aria-label={m.account_email_new()}
          autoComplete="email"
          onChange={(e) => setNewEmail(e.target.value)}
          placeholder={m.account_email_placeholder()}
          spellCheck={false}
          type="email"
          value={newEmail}
        />
        {sentTo ? (
          <p
            className="border-warning/30 bg-warning/5 flex items-start gap-2 rounded-lg border p-3 text-xs"
            role="status"
          >
            <MailIcon className="text-warning size-4 shrink-0" />
            <span>
              <ParaglideMessage
                inputs={{ email, next: sentTo }}
                markup={{ b: ({ children }) => <strong>{children}</strong> }}
                message={m.account_email_sent}
              />
            </span>
          </p>
        ) : null}
      </div>
    </SettingsCard>
  );
}

function MethodRow({
  action,
  children,
  icon,
  title,
}: {
  action?: ReactNode;
  children: ReactNode;
  icon: ReactNode;
  title: ReactNode;
}) {
  return (
    <li className="flex items-center gap-3 px-4 py-3">
      <span className="bg-muted text-muted-foreground grid size-8 shrink-0 place-items-center rounded-lg">
        {icon}
      </span>
      <div className="grid min-w-0 flex-1 text-sm">
        <span className="flex items-center gap-2 font-medium">{title}</span>
        <span className="text-muted-foreground text-xs">{children}</span>
      </div>
      {action}
    </li>
  );
}

export function SignInMethodsCard({
  accounts,
  email,
  twoFactorEnabled,
}: {
  accounts: Account[];
  email: string;
  twoFactorEnabled: boolean;
}) {
  const organization = useOrganization();
  const { refresh } = useRouter();
  const [pending, startTransition] = useTransition();
  const google = accounts.find(({ providerId }) => providerId === "google");
  const password = accounts.find(
    ({ providerId }) => providerId === "credential",
  );
  return (
    <SettingsCard
      className="@3xl/main:col-span-2"
      description={m.account_methods_hint()}
      title={m.account_methods()}
    >
      <ul className="divide-y border-t">
        <MethodRow
          action={
            google ? (
              <Button
                disabled={pending || accounts.length < 2}
                onClick={() =>
                  startTransition(async () => {
                    const { error } = await authClient.unlinkAccount({
                      accountId: google.accountId,
                    });
                    if (error) {
                      toast.error(
                        error.message ?? m.account_google_disconnect_failed(),
                      );
                      return;
                    }
                    toast.success(m.account_google_disconnected());
                    await refresh();
                  })
                }
                size="sm"
                variant="ghost"
              >
                {m.account_google_disconnect()}
              </Button>
            ) : (
              <Button
                disabled={pending}
                onClick={() =>
                  startTransition(async () => {
                    const { error } = await authClient.linkSocial({
                      provider: "google",
                      callbackURL: pageUrl(
                        organizationPage(organization, "/account"),
                      ),
                    });
                    if (error) {
                      toast.error(
                        error.message ?? m.account_google_connect_failed(),
                      );
                    }
                  })
                }
                size="sm"
                variant="outline"
              >
                {m.account_google_connect()}
              </Button>
            )
          }
          icon={<GoogleIcon />}
          title={
            <>
              Google
              {google ? (
                <Badge className={ON}>{m.account_google_connected()}</Badge>
              ) : null}
            </>
          }
        >
          {google
            ? m.account_google_since({ date: formatDate(google.createdAt) })
            : m.account_google_hint()}
        </MethodRow>
        <MethodRow
          action={
            password ? null : (
              <Button
                disabled={pending}
                onClick={() =>
                  startTransition(async () => {
                    const { error } = await authClient.requestPasswordReset({
                      email,
                      redirectTo: pageUrl("/reset-password"),
                    });
                    if (error) {
                      toast.error(error.message ?? m.account_link_failed());
                      return;
                    }
                    toast.success(m.account_link_sent_first({ email }));
                  })
                }
                size="sm"
                variant="outline"
              >
                {m.account_password_add()}
              </Button>
            )
          }
          icon={<LockIcon className="size-4" />}
          title={
            <>
              {m.account_password()}
              {password ? (
                <Badge className={ON}>{m.account_password_set()}</Badge>
              ) : null}
            </>
          }
        >
          {password
            ? m.account_password_since({ date: formatDate(password.updatedAt) })
            : m.account_password_none()}
        </MethodRow>
        <MethodRow
          icon={<MailIcon className="size-4" />}
          title={
            <>
              {m.account_email_method()}
              <Badge className="rounded-md" variant="secondary">
                {twoFactorEnabled
                  ? m.account_email_method_off()
                  : m.account_email_method_on()}
              </Badge>
            </>
          }
        >
          {twoFactorEnabled
            ? m.account_email_method_off_hint()
            : m.account_email_method_hint()}
        </MethodRow>
      </ul>
    </SettingsCard>
  );
}

function GoogleIcon() {
  return (
    <svg aria-hidden="true" className="size-4" viewBox="0 0 256 262">
      <path
        d="M255.878 133.451c0-10.734-.871-18.567-2.756-26.69H130.55v48.448h71.947c-1.45 12.04-9.283 30.172-26.69 42.356l38.755 30.023c24.659-22.774 38.875-56.282 38.875-96.027"
        fill="#4285F4"
      />
      <path
        d="M130.55 261.1c35.248 0 64.839-11.605 86.453-31.622l-41.196-31.913c-11.024 7.688-25.82 13.055-45.257 13.055c-34.523 0-63.824-22.773-74.269-54.25l-40.298 31.187C35.393 231.798 79.49 261.1 130.55 261.1"
        fill="#34A853"
      />
      <path
        d="M56.281 156.37c-2.756-8.123-4.351-16.827-4.351-25.82c0-8.994 1.595-17.697 4.206-25.82L15.26 71.312C5.077 89.644 0 109.517 0 130.55s5.077 40.905 13.925 58.602z"
        fill="#FBBC05"
      />
      <path
        d="M130.55 50.479c24.514 0 41.05 10.589 50.479 19.438l36.844-35.974C195.245 12.91 165.798 0 130.55 0C79.49 0 35.393 29.301 13.925 71.947l42.211 32.783c10.59-31.477 39.891-54.251 74.414-54.251"
        fill="#EB4335"
      />
    </svg>
  );
}
