import { Badge } from "@rechop/ui/components/badge";
import { Button } from "@rechop/ui/components/button";
import { Separator } from "@rechop/ui/components/separator";
import { Skeleton } from "@rechop/ui/components/skeleton";
import { Spinner } from "@rechop/ui/components/spinner";
import {
  ToggleGroup,
  ToggleGroupItem,
} from "@rechop/ui/components/toggle-group";
import { Await, defineRoute } from "@teyik0/furin";
import { Link } from "@teyik0/furin/link";
import { t } from "elysia";
import {
  BadgeCheckIcon,
  BotIcon,
  PencilIcon,
  ShieldAlertIcon,
  ShieldCheckIcon,
  Undo2Icon,
} from "lucide-react";
import { useState, useTransition } from "react";

import { AuthHeading } from "../../../components/auth-heading";
import { agentRequestIn } from "../../../lib/agent-request";
import { authClient } from "../../../lib/api";
import { backToSignIn, scopeLabels } from "./constants";

export const route = defineRoute("/(login)/consent/")
  .config({
    mode: "ssg",
    query: t.Object({
      client_id: t.Optional(t.String()),
      redirect_uri: t.Optional(t.String()),
      scope: t.Optional(t.String()),
    }),
  })
  .requestLoader(
    async ({ headers, query, request }): Promise<{ view: ConsentView }> => {
      const agent = agentRequestIn(new URL(request.url).search);
      const signIn = { ...backToSignIn, to: `${backToSignIn.to}${agent}` };
      const fetchOptions = { headers: { cookie: headers.get("cookie") ?? "" } };
      const { data: session, error } = await authClient.getSession({
        query: { disableCookieCache: true },
        fetchOptions,
      });
      if (error || !session) {
        return {
          view: {
            kind: "denied",
            link: signIn,
            message: "We couldn’t check your account. Sign in and try again.",
            title: "Session expired",
          },
        };
      }
      const { data: organizations } = await authClient.organization.list({
        fetchOptions,
      });
      if (!organizations?.length) {
        return {
          view: {
            kind: "denied",
            link: signIn,
            message:
              "Only members of an organization can connect an MCP app to its back office.",
            title: "No access",
          },
        };
      }
      if (!session.user.twoFactorEnabled) {
        return {
          view: {
            kind: "denied",
            link: {
              label: "Turn On Two-Factor",
              to: `/two-factor/setup${agent}`,
            },
            message:
              "Turn on two-factor authentication to connect an app to your back office. It takes a minute with an authenticator app.",
            title: "Protect your account first",
          },
        };
      }
      const clientId = query.client_id;
      const { data, error: unknownClient } = clientId
        ? await authClient.oauth2.publicClient({
            query: { client_id: clientId },
            fetchOptions,
          })
        : { data: null };
      return {
        view: {
          clientHost: clientId && hostOf(clientId),
          clientName: data?.client_name ?? "MCP client",
          kind: "consent",
          organizationId:
            organizations.find(
              ({ id }) => id === session.session.activeOrganizationId,
            )?.id ?? organizations[0]?.id,
          organizations: organizations.map(({ id, name }) => ({ id, name })),
          redirectHost: query.redirect_uri && hostOf(query.redirect_uri),
          scopes: (query.scope ?? "").split(" ").filter(Boolean),
          verified:
            !unknownClient && (clientId?.startsWith("https://") ?? false),
        },
      };
    },
  )
  .head(() => ({ meta: [{ title: "Authorize MCP Client — Rechop" }] }))
  .page(({ view }) => (
    <Await fallback={<Skeleton className="h-64 rounded-xl" />} resolve={view}>
      {(state) =>
        state.kind === "denied" ? <Denied {...state} /> : <Consent {...state} />
      }
    </Await>
  ));

const scopeLabel = (scope: string) => scopeLabels[scope] ?? scope;

const hostOf = (value: string) =>
  URL.canParse(value) ? new URL(value).host || value : value;

interface ConsentDetails {
  clientHost?: string;
  clientName: string;
  kind: "consent";
  organizationId?: string;
  organizations: { id: string; name: string }[];
  redirectHost?: string;
  scopes: string[];
  verified: boolean;
}

interface Denial {
  kind: "denied";
  link: { label: string; to: string };
  message: string;
  title: string;
}

type ConsentView = ConsentDetails | Denial;

function Denied({ link, message, title }: Denial) {
  const toSignIn = link.label === backToSignIn.label;
  return (
    <>
      <AuthHeading title={title}>{message}</AuthHeading>
      <Button
        nativeButton={false}
        render={<Link to={link.to} />}
        variant={toSignIn ? "outline" : "default"}
      >
        {toSignIn ? (
          <Undo2Icon data-icon="inline-start" />
        ) : (
          <ShieldCheckIcon data-icon="inline-start" />
        )}
        {link.label}
      </Button>
    </>
  );
}

function Consent({
  clientHost,
  clientName,
  organizationId,
  organizations,
  redirectHost,
  scopes,
  verified,
}: ConsentDetails) {
  const [error, setError] = useState<string>();
  const [isPending, startTransition] = useTransition();
  const [organization, setOrganization] = useState(organizationId);

  const decide = (accept: boolean) => {
    setError(undefined);
    startTransition(async () => {
      if (accept && organization) {
        const { error: switchFailure } =
          await authClient.organization.setActive({
            organizationId: organization,
          });
        if (switchFailure) {
          setError(
            switchFailure.message ?? "Couldn’t select the organization.",
          );
          return;
        }
      }
      const { error: failure } = await authClient.oauth2.consent({ accept });
      if (failure) {
        setError(failure.message ?? "Authorization failed. Try again.");
      }
    });
  };

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-2">
        <p className="text-muted-foreground font-mono text-[0.65rem] tracking-[0.28em] uppercase">
          MCP access request
        </p>
        <h1 className="text-2xl font-semibold tracking-tight text-balance">
          Authorize This App
        </h1>
        <p className="text-muted-foreground text-sm text-pretty">
          An app wants to connect to the back office of{" "}
          {organizations.length > 1
            ? "one of your organizations"
            : (organizations[0]?.name ?? "your organization")}
          .
        </p>
      </header>

      <div className="bg-card/60 rounded-xl border p-4 shadow-xs">
        <div className="flex items-center gap-3">
          <div className="bg-primary/10 text-primary flex size-10 shrink-0 items-center justify-center rounded-lg">
            <BotIcon aria-hidden="true" className="size-5" />
          </div>
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold">{clientName}</p>
            <p
              className="text-muted-foreground truncate font-mono text-[0.65rem]"
              translate="no"
            >
              {clientHost}
            </p>
          </div>
          {verified ? (
            <Badge
              className="ml-auto shrink-0"
              title={`Rechop loaded this app’s details from ${clientHost}.`}
              variant="secondary"
            >
              <BadgeCheckIcon data-icon="inline-start" />
              Verified domain
            </Badge>
          ) : (
            <Badge
              className="ml-auto shrink-0"
              title="This name is supplied by the app, not verified by Rechop."
              variant="outline"
            >
              Unverified
            </Badge>
          )}
        </div>

        <Separator className="my-4" />

        <p className="text-muted-foreground text-[0.65rem] font-medium tracking-wide uppercase">
          Can access
        </p>
        <ul className="mt-2 flex flex-col gap-2">
          {scopes.map((scope) => (
            <li className="flex items-start gap-2 text-sm" key={scope}>
              {scope === "mcp:write" ? (
                <PencilIcon
                  aria-hidden="true"
                  className="mt-0.5 size-4 shrink-0 text-amber-600"
                />
              ) : (
                <ShieldCheckIcon
                  aria-hidden="true"
                  className="mt-0.5 size-4 shrink-0 text-emerald-600"
                />
              )}
              <span>{scopeLabel(scope)}</span>
            </li>
          ))}
        </ul>

        {organizations.length > 1 ? (
          <>
            <Separator className="my-4" />
            <p className="text-muted-foreground text-[0.65rem] font-medium tracking-wide uppercase">
              Organization
            </p>
            <ToggleGroup
              aria-label="Organization"
              className="mt-2 w-full flex-wrap"
              onValueChange={([next]) => (next ? setOrganization(next) : null)}
              spacing={1}
              value={organization ? [organization] : []}
              variant="outline"
            >
              {organizations.map(({ id, name }) => (
                <ToggleGroupItem key={id} value={id}>
                  {name}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </>
        ) : null}

        {redirectHost ? (
          <>
            <Separator className="my-4" />
            <div className="flex items-center justify-between gap-3 text-xs">
              <span className="text-muted-foreground">Redirects to</span>
              <span className="truncate font-mono" translate="no">
                {redirectHost}
              </span>
            </div>
          </>
        ) : null}
      </div>

      <div className="flex gap-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3">
        <ShieldAlertIcon
          aria-hidden="true"
          className="mt-0.5 size-4 shrink-0 text-amber-600"
        />
        <p className="text-xs text-pretty text-amber-900 dark:text-amber-200">
          Only authorize if you started this connection. You can revoke access
          later in Account → Sessions.
        </p>
      </div>

      {error ? (
        <p aria-live="polite" className="text-destructive text-sm" role="alert">
          {error}
        </p>
      ) : null}

      <div className="flex flex-col gap-2">
        <Button
          className="w-full"
          disabled={isPending}
          onClick={() => decide(true)}
          size="lg"
        >
          {isPending ? (
            <>
              <Spinner className="size-4" />
              Authorizing…
            </>
          ) : (
            "Authorize Access"
          )}
        </Button>
        <Button
          className="w-full"
          disabled={isPending}
          onClick={() => decide(false)}
          size="lg"
          variant="outline"
        >
          Deny
        </Button>
      </div>
    </div>
  );
}
