import { canManageKeys } from "@spice-world/server/modules/organizations/access";
import { Skeleton } from "@spice-world/ui/components/skeleton";
import {
  ToggleGroup,
  ToggleGroupItem,
} from "@spice-world/ui/components/toggle-group";
import { Await, defer, defineRoute } from "@teyik0/furin";
import { useNavigate } from "@teyik0/furin/link";
import { t } from "elysia";
import { LockIcon, MonitorIcon, UserIcon } from "lucide-react";
import { useOptimistic, useTransition } from "react";

import { Page } from "../../../components/page";
import { api, authClient } from "../../../lib/api";
import { AccountRail } from "./components/account-rail";
import { ApiKeysCard } from "./components/api-keys-card";
import { AppsCard } from "./components/apps-card";
import { ConnectCard } from "./components/connect-card";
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
  })
  .loader(async ({ headers: { cookie }, request }) => {
    const fetchOptions = { headers: { cookie: cookie ?? "" } };
    const requests = (async () => {
      try {
        const results = await Promise.all([
          authClient.listAccounts({ fetchOptions }),
          authClient.passkey.listUserPasskeys({ fetchOptions }),
          api.account.sessions.get({ headers: fetchOptions.headers }),
          api.account.apps.get({ headers: fetchOptions.headers }),
          api.organization["api-keys"].get({ headers: fetchOptions.headers }),
          authClient.organization.getFullOrganization({ fetchOptions }),
          authClient.organization.getActiveMemberRole({ fetchOptions }),
        ]);
        return { results };
      } catch (error) {
        return { error };
      }
    })();
    const session = await authClient.getSession({
      query: { disableCookieCache: true },
      fetchOptions,
    });
    if (session.error || !session.data) {
      throw new Error(session.error?.message ?? "No session");
    }
    const lists = (async () => {
      const settled = await requests;
      if ("error" in settled) {
        throw settled.error;
      }
      const [
        accounts,
        passkeys,
        sessions,
        apps,
        apiKeys,
        organization,
        memberRole,
      ] = settled.results;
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
      if (organization.error) {
        throw new Error(organization.error.message);
      }
      if (apiKeys.error && apiKeys.error.status !== 403) {
        throw apiKeys.error;
      }
      return {
        accounts: accounts.data,
        apiKeys: apiKeys.error ? null : apiKeys.data,
        apps: apps.data,
        managesKeys: memberRole.data
          ? canManageKeys(memberRole.data.role, "create")
          : false,
        organizationId: organization.data?.id,
        organizationName: organization.data?.name ?? "your organization",
        passkeys: passkeys.data,
        sessions: sessions.data,
      };
    })();
    return defer({
      currentSession: session.data.session.id,
      lists,
      mcpUrl: new URL("/mcp", request.url).href,
      me: session.data.user,
    });
  })
  .head(() => ({ meta: [{ title: "Account — Spice World" }] }))
  .page(({ currentSession, lists, mcpUrl, me, query }) => {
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
    const twoFactorEnabled = Boolean(me.twoFactorEnabled);

    return (
      <Page title="Account">
        <Await fallback={<AccountSkeleton />} resolve={lists}>
          {({
            accounts,
            apiKeys,
            apps,
            managesKeys,
            organizationId,
            organizationName,
            passkeys,
            sessions,
          }) => {
            const hasPassword = accounts.some(
              ({ providerId }) => providerId === "credential",
            );
            return (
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
                      Two-factor authentication is required for members. Set it
                      up below to access the back office.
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
                        <EmailCard
                          email={me.email}
                          verified={me.emailVerified}
                        />
                        <SignInMethodsCard
                          accounts={accounts}
                          email={me.email}
                          twoFactorEnabled={twoFactorEnabled}
                        />
                      </>
                    ) : null}
                    {current === "security" ? (
                      <>
                        <PasswordCard
                          email={me.email}
                          hasPassword={hasPassword}
                        />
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
                        <ConnectCard mcpUrl={mcpUrl} />
                        <AppsCard apps={apps} />
                        {apiKeys ? (
                          <ApiKeysCard
                            apiKeys={apiKeys}
                            canManage={managesKeys}
                            key={organizationId}
                            organizationName={organizationName}
                          />
                        ) : null}
                      </>
                    ) : null}
                  </div>
                </div>
              </div>
            );
          }}
        </Await>
      </Page>
    );
  });

function AccountSkeleton() {
  return (
    <div
      aria-hidden="true"
      className="grid max-w-6xl items-start gap-6 @3xl/main:grid-cols-[18.75rem_minmax(0,1fr)]"
    >
      <Skeleton className="h-96 rounded-xl" />
      <div className="flex flex-col gap-4">
        <Skeleton className="h-8 w-72" />
        <div className="grid items-start gap-4 @3xl/main:grid-cols-2">
          <Skeleton className="h-40 rounded-xl" />
          <Skeleton className="h-40 rounded-xl" />
        </div>
      </div>
    </div>
  );
}

const TABS = [
  ["profile", "Profile", UserIcon],
  ["security", "Security", LockIcon],
  ["sessions", "Sessions", MonitorIcon],
] as const;

type Tab = (typeof TABS)[number][0];
