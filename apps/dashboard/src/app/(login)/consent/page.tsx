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
import { m } from "../../../paraglide/messages";
import { scopeLabels, WRITE_SCOPES } from "./constants";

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
      const fetchOptions = { headers: { cookie: headers.get("cookie") ?? "" } };
      const { data: session, error } = await authClient.getSession({
        query: { disableCookieCache: true },
        fetchOptions,
      });
      if (error || !session) {
        return {
          view: {
            kind: "denied",
            reason: "expired",
            to: `/signin${agent}`,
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
            reason: "no-member",
            to: `/signin${agent}`,
          },
        };
      }
      if (!session.user.twoFactorEnabled) {
        return {
          view: {
            kind: "denied",
            reason: "no-two-factor",
            to: `/two-factor/setup${agent}`,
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
          clientName: data?.client_name ?? null,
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
  .head(() => ({ meta: [{ title: `${m.auth_consent_title()} — Rechop` }] }))
  .page(({ view }) => (
    <Await fallback={<Skeleton className="h-64 rounded-xl" />} resolve={view}>
      {(state) =>
        state.kind === "denied" ? <Denied {...state} /> : <Consent {...state} />
      }
    </Await>
  ));

const scopeLabel = (scope: string) => scopeLabels[scope]?.() ?? scope;

const hostOf = (value: string) =>
  URL.canParse(value) ? new URL(value).host || value : value;

interface ConsentDetails {
  clientHost?: string;
  clientName: string | null;
  kind: "consent";
  organizationId?: string;
  organizations: { id: string; name: string }[];
  redirectHost?: string;
  scopes: string[];
  verified: boolean;
}

const DENIALS = {
  expired: {
    detail: m.auth_consent_expired_detail,
    title: m.auth_consent_expired,
  },
  "no-member": {
    detail: m.auth_consent_no_member_detail,
    title: m.auth_no_access,
  },
  "no-two-factor": {
    detail: m.auth_consent_protect_detail,
    title: m.auth_consent_protect,
  },
};

interface Denial {
  kind: "denied";
  reason: keyof typeof DENIALS;
  to: string;
}

type ConsentView = ConsentDetails | Denial;

function Denied({ reason, to }: Denial) {
  const { detail, title } = DENIALS[reason];
  const toSignIn = reason !== "no-two-factor";
  return (
    <>
      <AuthHeading title={title()}>{detail()}</AuthHeading>
      <Button
        nativeButton={false}
        render={<Link to={to} />}
        variant={toSignIn ? "outline" : "default"}
      >
        {toSignIn ? (
          <Undo2Icon data-icon="inline-start" />
        ) : (
          <ShieldCheckIcon data-icon="inline-start" />
        )}
        {toSignIn ? m.auth_back_to_sign_in() : m.auth_consent_two_factor()}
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
          setError(switchFailure.message ?? m.auth_organization_failed());
          return;
        }
      }
      const { error: failure } = await authClient.oauth2.consent({ accept });
      if (failure) {
        setError(failure.message ?? m.auth_authorize_failed());
      }
    });
  };

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-2">
        <p className="text-muted-foreground font-mono text-[0.65rem] tracking-[0.28em] uppercase">
          {m.auth_consent_eyebrow()}
        </p>
        <h1 className="text-2xl font-semibold tracking-tight text-balance">
          {m.auth_consent_heading()}
        </h1>
        <p className="text-muted-foreground text-sm text-pretty">
          {organizations.length > 1
            ? m.auth_consent_intro_many()
            : m.auth_consent_intro({
                organization: organizations[0]?.name ?? "",
              })}
        </p>
      </header>

      <div className="bg-card/60 rounded-xl border p-4 shadow-xs">
        <div className="flex items-center gap-3">
          <div className="bg-primary/10 text-primary flex size-10 shrink-0 items-center justify-center rounded-lg">
            <BotIcon aria-hidden="true" className="size-5" />
          </div>
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold">
              {clientName ?? m.auth_consent_default_client()}
            </p>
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
              title={m.auth_consent_verified_detail({
                host: clientHost ?? "",
              })}
              variant="secondary"
            >
              <BadgeCheckIcon data-icon="inline-start" />
              {m.auth_consent_verified()}
            </Badge>
          ) : (
            <Badge
              className="ml-auto shrink-0"
              title={m.auth_consent_unverified_detail()}
              variant="outline"
            >
              {m.auth_consent_unverified()}
            </Badge>
          )}
        </div>

        <Separator className="my-4" />

        <p className="text-muted-foreground text-[0.65rem] font-medium tracking-wide uppercase">
          {m.auth_consent_scopes()}
        </p>
        <ul className="mt-2 flex flex-col gap-2">
          {scopes.map((scope) => (
            <li className="flex items-start gap-2 text-sm" key={scope}>
              {WRITE_SCOPES.has(scope) ? (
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
              {m.auth_consent_organization()}
            </p>
            <ToggleGroup
              aria-label={m.auth_consent_organization()}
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
              <span className="text-muted-foreground">
                {m.auth_consent_redirect()}
              </span>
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
          {m.auth_consent_notice()}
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
              {m.auth_consent_pending()}
            </>
          ) : (
            m.auth_consent_submit()
          )}
        </Button>
        <Button
          className="w-full"
          disabled={isPending}
          onClick={() => decide(false)}
          size="lg"
          variant="outline"
        >
          {m.auth_consent_deny()}
        </Button>
      </div>
    </div>
  );
}
