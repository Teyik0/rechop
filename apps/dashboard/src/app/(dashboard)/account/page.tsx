import {
  ToggleGroup,
  ToggleGroupItem,
} from "@spice-world/ui/components/toggle-group";
import { defineRoute } from "@teyik0/furin";
import { useNavigate } from "@teyik0/furin/link";
import { t } from "elysia";
import { LockIcon, MonitorIcon, UserIcon } from "lucide-react";
import { useOptimistic, useTransition } from "react";

import { Page } from "../../../components/page";
import { api, authClient } from "../../../lib/api";
import { AccountRail } from "./components/account-rail";
import type { Passkey } from "./components/passkeys-card";
import { PasskeysCard } from "./components/passkeys-card";
import { PasswordCard } from "./components/password-card";
import type { Account as LinkedAccount } from "./components/profile-cards";
import {
  EmailCard,
  NameCard,
  SignInMethodsCard,
} from "./components/profile-cards";
import type { Session } from "./components/sessions-card";
import { SessionsCard } from "./components/sessions-card";
import { TwoFactorCard } from "./components/two-factor-card";

export const route = defineRoute("/(dashboard)/account/")
  .config({
    mode: "ssr",
    query: t.Object(
      {
        tab: t.Optional(
          t.Union([
            t.Literal("profile"),
            t.Literal("security"),
            t.Literal("sessions"),
          ]),
        ),
      },
      { additionalProperties: false },
    ),
    loaderDeps: () => ({}),
  })
  .loader(async ({ headers: { cookie } }) => {
    const fetchOptions = { headers: { cookie: cookie ?? "" } };
    const [session, accounts, passkeys, sessions] = await Promise.all([
      authClient.getSession({
        query: { disableCookieCache: true },
        fetchOptions,
      }),
      authClient.listAccounts({ fetchOptions }),
      authClient.passkey.listUserPasskeys({ fetchOptions }),
      api.account.sessions.get({ headers: fetchOptions.headers }),
    ]);
    if (session.error || !session.data) {
      throw new Error(session.error?.message ?? "No session");
    }
    if (accounts.error) {
      throw new Error(accounts.error.message);
    }
    if (passkeys.error) {
      throw new Error(passkeys.error.message);
    }
    if (sessions.error) {
      throw sessions.error;
    }
    return {
      accounts: accounts.data,
      currentSession: session.data.session.token,
      me: session.data.user,
      passkeys: passkeys.data,
      sessions: sessions.data,
    };
  })
  .head(() => ({ meta: [{ title: "Account — Spice World" }] }))
  .page(({ accounts, currentSession, me, passkeys, query, sessions }) => (
    <Page title="Account">
      <Account
        accounts={accounts}
        currentSession={currentSession}
        me={me}
        passkeys={passkeys}
        query={query}
        sessions={sessions}
      />
    </Page>
  ));

const TABS = [
  ["profile", "Profile", UserIcon],
  ["security", "Security", LockIcon],
  ["sessions", "Sessions", MonitorIcon],
] as const;

type Tab = (typeof TABS)[number][0];

function Account({
  accounts,
  currentSession,
  me,
  passkeys,
  query,
  sessions,
}: {
  accounts: LinkedAccount[];
  currentSession: string;
  me: (typeof authClient.$Infer.Session)["user"];
  passkeys: Passkey[];
  query: { tab?: Tab };
  sessions: Session[];
}) {
  const navigate = useNavigate();
  const [, startTransition] = useTransition();
  const [current, setCurrent] = useOptimistic<Tab>(query.tab ?? "profile");
  const select = (next: Tab) =>
    startTransition(async () => {
      setCurrent(next);
      await navigate({ to: "/account", search: { tab: next }, replace: true });
    });
  const hasPassword = accounts.some(
    ({ providerId }) => providerId === "credential",
  );
  const twoFactorEnabled = Boolean(me.twoFactorEnabled);

  return (
    <div className="grid max-w-6xl items-start gap-6 lg:grid-cols-[18.75rem_minmax(0,1fr)]">
      <AccountRail
        checks={[
          {
            label: "Email verified",
            done: me.emailVerified,
            detail: me.emailVerified ? "Yes" : "Pending",
          },
          {
            label: "Two-factor on",
            done: twoFactorEnabled,
            detail: twoFactorEnabled ? "App" : "Required",
          },
          {
            label: "Passkey added",
            done: passkeys.length > 0,
            detail: String(passkeys.length),
          },
          {
            label: "Password set",
            done: hasPassword,
            detail: hasPassword ? "Yes" : "No",
          },
        ]}
        me={me}
        onCheck={() => select("security")}
      />
      <div className="flex min-w-0 flex-col gap-4">
        {twoFactorEnabled ? null : (
          <p
            className="border-warning/30 bg-warning/5 rounded-xl border p-3.5 text-sm"
            role="status"
          >
            Two-factor authentication is required for admins. Set it up below to
            access the back office.
          </p>
        )}
        <ToggleGroup
          aria-label="Account sections"
          className="bg-muted p-0.5"
          onValueChange={([value]) => {
            const next = TABS.find(([key]) => key === value)?.[0];
            if (next) {
              select(next);
            }
          }}
          spacing={0.5}
          value={[current]}
        >
          {TABS.map(([key, label, Icon]) => (
            <ToggleGroupItem
              className="text-muted-foreground aria-pressed:bg-background aria-pressed:text-foreground h-7 aria-pressed:shadow-xs"
              key={key}
              value={key}
            >
              <Icon />
              {label}
              {key === "sessions" ? (
                <span className="text-muted-foreground text-xs tabular-nums">
                  {sessions.length}
                </span>
              ) : null}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <div className="grid items-start gap-4 lg:grid-cols-2">
          {current === "profile" ? (
            <>
              <NameCard name={me.name} />
              <EmailCard email={me.email} verified={me.emailVerified} />
              <SignInMethodsCard
                accounts={accounts}
                email={me.email}
                twoFactorEnabled={twoFactorEnabled}
              />
            </>
          ) : null}
          {current === "security" ? (
            <>
              <PasswordCard email={me.email} hasPassword={hasPassword} />
              <TwoFactorCard
                enabled={twoFactorEnabled}
                hasPassword={hasPassword}
              />
              <PasskeysCard passkeys={passkeys} />
            </>
          ) : null}
          {current === "sessions" ? (
            <SessionsCard current={currentSession} sessions={sessions} />
          ) : null}
        </div>
      </div>
    </div>
  );
}
