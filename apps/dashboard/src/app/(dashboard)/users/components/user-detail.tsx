import type * as UserModel from "@spice-world/server/modules/users/model";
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
import { Label } from "@spice-world/ui/components/label";
import { Textarea } from "@spice-world/ui/components/textarea";
import {
  ToggleGroup,
  ToggleGroupItem,
} from "@spice-world/ui/components/toggle-group";
import { useNavigate, useRouter } from "@teyik0/furin/link";
import {
  BadgeCheckIcon,
  BanIcon,
  CalendarIcon,
  CopyIcon,
  ExternalLinkIcon,
  LogOutIcon,
  MailIcon,
  MonitorIcon,
  ShieldIcon,
  SmartphoneIcon,
  UserIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { ConfirmDelete } from "../../../../components/confirm-delete";
import { authClient } from "../../../../lib/api";
import { formatAgo, formatDate } from "../../../../lib/format";
import { BannedBadge, RoleBadge, UserAvatar } from "./user-ui";

type Session = (typeof authClient.$Infer.Session)["session"];

const copy = async (text: string) => {
  try {
    await navigator.clipboard.writeText(text);
    toast.success("Copied to clipboard.");
  } catch {
    toast.error("Couldn’t copy to the clipboard.");
  }
};

function Panel({
  action,
  children,
  className = "",
  title,
}: {
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  title: string;
}) {
  return (
    <section
      className={`bg-card overflow-hidden rounded-xl border ${className}`}
    >
      <h2 className="flex h-12 items-center gap-2 border-b px-4 text-sm font-semibold">
        {title}
        {action}
      </h2>
      {children}
    </section>
  );
}

const DURATIONS = [
  ["1 day", 86_400],
  ["7 days", 604_800],
  ["30 days", 2_592_000],
  ["Permanent", undefined],
] as const;

function BanDialog({
  profile,
  sessions,
}: {
  profile: UserModel.userResult;
  sessions: number;
}) {
  const { refresh } = useRouter();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [duration, setDuration] = useState<string>("7 days");
  const [pending, startTransition] = useTransition();
  const name = profile.name || profile.email;

  return (
    <Dialog onOpenChange={setOpen} open={open}>
      <DialogTrigger render={<Button variant="destructive" />}>
        <BanIcon data-icon="inline-start" />
        Ban
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Ban {name}?</DialogTitle>
          <DialogDescription>
            They won’t be able to sign in or place orders until the ban ends.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-2">
          <Label htmlFor="ban-reason">Reason</Label>
          <Textarea
            id="ban-reason"
            maxLength={500}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Visible to admins only…"
            value={reason}
          />
        </div>
        <div className="grid gap-2">
          <p className="text-sm font-medium" id="ban-duration">
            Duration
          </p>
          <ToggleGroup
            aria-labelledby="ban-duration"
            className="bg-muted w-full p-0.5"
            onValueChange={([value]) => {
              if (value) {
                setDuration(value);
              }
            }}
            spacing={0.5}
            value={[duration]}
          >
            {DURATIONS.map(([label]) => (
              <ToggleGroupItem
                className="text-muted-foreground aria-pressed:bg-background aria-pressed:text-foreground h-7 flex-1 aria-pressed:shadow-xs"
                key={label}
                value={label}
              >
                {label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </div>
        {sessions ? (
          <p className="bg-muted text-muted-foreground flex items-center gap-2 rounded-lg p-2.5 text-xs">
            <LogOutIcon className="size-3.5" />
            {sessions === 1
              ? "Their active session will be signed out."
              : `Their ${sessions} active sessions will be signed out.`}
          </p>
        ) : null}
        <DialogFooter>
          <DialogClose render={<Button type="button" variant="outline" />}>
            Cancel
          </DialogClose>
          <Button
            className="bg-destructive hover:bg-destructive/90 text-white"
            disabled={pending}
            onClick={() =>
              startTransition(async () => {
                const { error } = await authClient.admin.banUser({
                  userId: profile.id,
                  banReason: reason.trim() || undefined,
                  banExpiresIn: DURATIONS.find(
                    ([label]) => label === duration,
                  )?.[1],
                });
                if (error) {
                  toast.error(error.message ?? "Couldn’t ban this user.");
                  return;
                }
                toast.success(`${name} is banned.`);
                setOpen(false);
                await refresh();
              })
            }
          >
            Ban User
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function UnbanButton({ profile }: { profile: UserModel.userResult }) {
  const { refresh } = useRouter();
  const [pending, startTransition] = useTransition();
  return (
    <Button
      disabled={pending}
      onClick={() =>
        startTransition(async () => {
          const { error } = await authClient.admin.unbanUser({
            userId: profile.id,
          });
          if (error) {
            toast.error(error.message ?? "Couldn’t unban this user.");
            return;
          }
          toast.success(`${profile.name || profile.email} is unbanned.`);
          await refresh();
        })
      }
      size="sm"
      variant="outline"
    >
      Unban
    </Button>
  );
}

export function UserHeader({
  profile,
  self,
  sessions,
}: {
  profile: UserModel.userResult;
  self: boolean;
  sessions: number;
}) {
  return (
    <>
      {profile.banned ? (
        <div
          className="border-destructive/30 bg-destructive/5 flex items-start gap-3 rounded-xl border p-3.5"
          role="status"
        >
          <BanIcon className="text-destructive mt-0.5 size-4 shrink-0" />
          <div className="min-w-0 flex-1 text-sm">
            <p className="font-medium">
              {profile.banExpires
                ? `This user is banned until ${formatDate(profile.banExpires)}`
                : "This user is banned permanently"}
            </p>
            <p className="text-muted-foreground">
              {profile.banReason
                ? `Reason: “${profile.banReason}”`
                : "No reason given."}
            </p>
          </div>
          <UnbanButton profile={profile} />
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-4">
        <UserAvatar className="size-14 text-lg" user={profile} />
        <div className="min-w-0">
          <h1 className="flex flex-wrap items-center gap-2 text-xl font-semibold tracking-tight">
            {profile.name || profile.email}
            <RoleBadge role={profile.role} />
            {profile.banned ? <BannedBadge /> : null}
          </h1>
          <div className="text-muted-foreground mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
            {profile.email ? (
              <button
                aria-label={`Copy ${profile.email}`}
                className="hover:text-foreground inline-flex items-center gap-1.5"
                onClick={() => copy(profile.email ?? "")}
                type="button"
              >
                <MailIcon className="size-3.5" />
                {profile.email}
                <CopyIcon className="size-3" />
              </button>
            ) : null}
            {profile.emailVerified ? (
              <span className="text-success inline-flex items-center gap-1.5">
                <BadgeCheckIcon className="size-3.5" />
                Verified
              </span>
            ) : (
              <span className="text-warning">Unverified</span>
            )}
            <span className="inline-flex items-center gap-1.5">
              <CalendarIcon className="size-3.5" />
              Joined {formatDate(profile.createdAt)}
            </span>
          </div>
        </div>
        {profile.banned || self ? null : (
          <div className="ml-auto">
            <BanDialog profile={profile} sessions={sessions} />
          </div>
        )}
      </div>
    </>
  );
}

const PROVIDERS: Record<string, string> = {
  credential: "Password",
  google: "Google",
};

export function UserDetails({ profile }: { profile: UserModel.userResult }) {
  return (
    <Panel title="Details">
      <dl className="[&_dt]:text-muted-foreground grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2.5 p-4 text-sm [&_dd]:truncate [&_dd]:text-right">
        <dt>User ID</dt>
        <dd>
          <button
            aria-label="Copy user ID"
            className="hover:text-foreground inline-flex max-w-full items-center gap-1.5 font-mono text-xs"
            onClick={() => copy(profile.id)}
            type="button"
          >
            <span className="truncate">{profile.id}</span>
            <CopyIcon className="size-3 shrink-0" />
          </button>
        </dd>
        <dt>Sign-in</dt>
        <dd>
          {profile.providers.map((id) => PROVIDERS[id] ?? id).join(", ") || "—"}
        </dd>
        <dt>Stripe Customer</dt>
        <dd>
          {profile.stripeCustomerId ? (
            <a
              className="inline-flex items-center gap-1 font-mono text-xs underline decoration-current/30 underline-offset-3 hover:decoration-current"
              href={`https://dashboard.stripe.com/customers/${profile.stripeCustomerId}`}
              rel="noopener"
              target="_blank"
            >
              {profile.stripeCustomerId}
              <ExternalLinkIcon className="size-3" />
            </a>
          ) : (
            "—"
          )}
        </dd>
        <dt>Updated</dt>
        <dd suppressHydrationWarning>{formatAgo(profile.updatedAt)}</dd>
      </dl>
    </Panel>
  );
}

const ROLES = [
  ["user", "Customer", UserIcon],
  ["admin", "Admin", ShieldIcon],
] as const;

export function UserRole({
  profile,
  self,
}: {
  profile: UserModel.userResult;
  self: boolean;
}) {
  const { refresh } = useRouter();
  const [pending, startTransition] = useTransition();
  return (
    <Panel title="Role">
      <div className="flex flex-col gap-2 p-4">
        <ToggleGroup
          aria-label="Role"
          className="bg-muted w-full p-0.5"
          disabled={self || pending}
          onValueChange={([value]) => {
            const role = ROLES.find(([key]) => key === value)?.[0];
            if (!role) {
              return;
            }
            startTransition(async () => {
              const { error } = await authClient.admin.setRole({
                userId: profile.id,
                role,
              });
              if (error) {
                toast.error(error.message ?? "Couldn’t change the role.");
                return;
              }
              toast.success("Role updated.");
              await refresh();
            });
          }}
          spacing={0.5}
          value={[profile.role]}
        >
          {ROLES.map(([key, label, Icon]) => (
            <ToggleGroupItem
              className="text-muted-foreground aria-pressed:bg-background aria-pressed:text-foreground h-7 flex-1 aria-pressed:shadow-xs"
              key={key}
              value={key}
            >
              <Icon />
              {label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <p className="text-muted-foreground text-xs">
          {self
            ? "You can’t change your own role."
            : "Admins get full access to this back office."}
        </p>
      </div>
    </Panel>
  );
}

const BROWSERS = [
  ["Edg/", "Edge"],
  ["Firefox/", "Firefox"],
  ["Chrome/", "Chrome"],
  ["Safari/", "Safari"],
] as const;
const SYSTEMS = [
  ["iPhone", "iOS"],
  ["iPad", "iPadOS"],
  ["Android", "Android"],
  ["Mac OS X", "macOS"],
  ["Windows", "Windows"],
  ["Linux", "Linux"],
] as const;

const MOBILE = /iPhone|iPad|Android/u;

const device = (agent: string | null | undefined) =>
  [BROWSERS, SYSTEMS]
    .map((list) => list.find(([needle]) => agent?.includes(needle))?.[1])
    .filter(Boolean)
    .join(" · ") || "Unknown device";

function RevokeButton({
  children,
  revoke,
}: {
  children: ReactNode;
  revoke: () => Promise<{ error: { message?: string } | null }>;
}) {
  const { refresh } = useRouter();
  const [pending, startTransition] = useTransition();
  return (
    <Button
      disabled={pending}
      onClick={() =>
        startTransition(async () => {
          const { error } = await revoke();
          if (error) {
            toast.error(error.message ?? "Couldn’t revoke the session.");
            return;
          }
          toast.success("Signed out.");
          await refresh();
        })
      }
      size="sm"
      variant="ghost"
    >
      {children}
    </Button>
  );
}

export function UserSessions({
  sessions,
  userId,
}: {
  sessions: Session[];
  userId: string;
}) {
  return (
    <Panel
      action={
        <>
          <span className="text-muted-foreground text-xs font-normal tabular-nums">
            {sessions.length} active
          </span>
          {sessions.length ? (
            <span className="ml-auto">
              <RevokeButton
                revoke={() => authClient.admin.revokeUserSessions({ userId })}
              >
                Revoke All
              </RevokeButton>
            </span>
          ) : null}
        </>
      }
      title="Sessions"
    >
      {sessions.length === 0 ? (
        <p className="text-muted-foreground p-4 text-sm">No active session.</p>
      ) : (
        <ul className="divide-y">
          {sessions.map((session) => {
            const Icon = MOBILE.test(session.userAgent ?? "")
              ? SmartphoneIcon
              : MonitorIcon;
            return (
              <li
                className="flex items-center gap-3 px-4 py-3"
                key={session.id}
              >
                <span className="bg-muted text-muted-foreground grid size-8 shrink-0 place-items-center rounded-lg">
                  <Icon className="size-4" />
                </span>
                <div className="grid min-w-0 flex-1 text-sm">
                  <span className="truncate font-medium">
                    {device(session.userAgent)}
                  </span>
                  <span
                    className="text-muted-foreground truncate text-xs tabular-nums"
                    suppressHydrationWarning
                  >
                    {[session.ipAddress, formatAgo(session.updatedAt)]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </div>
                <RevokeButton
                  revoke={() =>
                    authClient.admin.revokeUserSession({
                      sessionToken: session.token,
                    })
                  }
                >
                  Revoke
                </RevokeButton>
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}

export function UserDanger({
  ordersTotal,
  profile,
  self,
}: {
  ordersTotal: number;
  profile: UserModel.userResult;
  self: boolean;
}) {
  const navigate = useNavigate();
  return (
    <Panel className="border-destructive/30" title="Danger Zone">
      <div className="flex items-center justify-between gap-4 p-4">
        <p className="text-muted-foreground text-sm">
          {ordersTotal
            ? "Users with orders can’t be deleted. Ban them instead."
            : "Deletes the account and its sessions."}
        </p>
        <ConfirmDelete
          description="This deletes the account, its sign-in methods and its sessions. It can’t be undone."
          disabled={self || ordersTotal > 0}
          kind="user"
          name={profile.name || profile.email || "this user"}
          onConfirm={async () => {
            const { error } = await authClient.admin.removeUser({
              userId: profile.id,
            });
            if (error) {
              toast.error(error.message ?? "Couldn’t delete this user.");
              return;
            }
            toast.success("User deleted.");
            await navigate({ to: "/users" });
          }}
          size="sm"
        />
      </div>
    </Panel>
  );
}
