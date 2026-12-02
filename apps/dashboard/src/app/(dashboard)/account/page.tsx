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
import { ApiKeysCard } from "./components/api-keys-card";
import { AppsCard } from "./components/apps-card";
import { PasskeysCard } from "./components/passkeys-card";
import { PasswordCard } from "./components/password-card";
import {
  EmailCard,
  NameCard,
  SignInMethodsCard,
} from "./components/profile-cards";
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
    const [session, accounts, passkeys, sessions, apps, apiKeys] =
      await Promise.all([
        authClient.getSession({
          query: { disableCookieCache: true },
          fetchOptions,
        }),
        authClient.listAccounts({ fetchOptions }),
        authClient.passkey.listUserPasskeys({ fetchOptions }),
        api.account.sessions.get({ headers: fetchOptions.headers }),
        api.account.apps.get({ headers: fetchOptions.headers }),
        authClient.apiKey.list({ fetchOptions }),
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
    if (apps.error) {
      throw apps.error;
    }
    if (apiKeys.error) {
      throw new Error(apiKeys.error.message);
    }
    return {
      accounts: accounts.data,
      apiKeys: apiKeys.data.apiKeys,
      apps: apps.data,
      currentSession: session.data.session.id,
      me: session.data.user,
      passkeys: passkeys.data,
      sessions: sessions.data,
    };
  })
  .head(() => ({ meta: [{ title: "Account — Spice World" }] }))
  .page(
    ({
      accounts,
      apiKeys,
      apps,
      currentSession,
      me,
      passkeys,
      query,
      sessions,
    }) => {
      const navigate = useNavigate();
      const [isPending, startTransition] = useTransition();
      const [current, setCurrent] = useOptimistic<Tab>(query.tab ?? "profile");

      const select = (next: Tab) => {
        if (isPending) {
          return;
        }
        startTransition(async () => {
          setCurrent(next);
          await navigate({
            to: "/account",
            search: { tab: next },
            replace: true,
          });
        });
      };
      const hasPassword = accounts.some(
        ({ providerId }) => providerId === "credential",
      );
      const twoFactorEnabled = Boolean(me.twoFactorEnabled);

      return (
        <Page title="Account">
          <div className="grid max-w-6xl items-start gap-6 @3xl/main:grid-cols-[18.75rem_minmax(0,1fr)]">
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
                  Two-factor authentication is required for admins. Set it up
                  below to access the back office.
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
              <div className="grid items-start gap-4 @3xl/main:grid-cols-2">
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
                  <>
                    <SessionsCard
                      current={currentSession}
                      sessions={sessions}
                    />
                    <AppsCard apps={apps} />
                    <ApiKeysCard apiKeys={apiKeys} />
                  </>
                ) : null}
              </div>
            </div>
          </div>
        </Page>
      );
    },
  );

const TABS = [
  ["profile", "Profile", UserIcon],
  ["security", "Security", LockIcon],
  ["sessions", "Sessions", MonitorIcon],
] as const;

type Tab = (typeof TABS)[number][0];
