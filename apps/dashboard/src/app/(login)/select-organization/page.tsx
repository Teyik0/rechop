import { Button } from "@rechop/ui/components/button";
import { Skeleton } from "@rechop/ui/components/skeleton";
import { Spinner } from "@rechop/ui/components/spinner";
import { Await, defineRoute } from "@teyik0/furin";
import { Link, useRouter } from "@teyik0/furin/link";
import { t } from "elysia";
import { ChevronRightIcon, Undo2Icon } from "lucide-react";
import { useEffect, useState, useTransition } from "react";

import { AuthHeading } from "../../../components/auth-heading";
import { Logo } from "../../../components/logo";
import { agentRequest, useAgentLink } from "../../../lib/agent-request";
import { authClient } from "../../../lib/api";
import { localized } from "../../../lib/links";
import { isPlatformAdmin } from "../../../lib/platform";
import { m } from "../../../paraglide/messages";

export const route = defineRoute("/(login)/select-organization/")
  .config({
    mode: "ssg",
    query: t.Object({ client_id: t.Optional(t.String()) }),
  })
  .requestLoader(async ({ headers, query }) => {
    const fetchOptions = { headers: { cookie: headers.get("cookie") ?? "" } };
    const [{ data: session }, { data: organizations }] = await Promise.all([
      authClient.getSession({
        query: { disableCookieCache: true },
        fetchOptions,
      }),
      authClient.organization.list({ fetchOptions }),
    ]);
    return {
      view: {
        oauth: Boolean(query.client_id),
        organizations: (organizations ?? []).map(({ id, name }) => ({
          id,
          name,
        })),
        platform: session ? isPlatformAdmin(session.user) : false,
      },
    };
  })
  .head(() => ({
    meta: [{ title: `${m.auth_organization_title()} — Rechop` }],
  }))
  .page(({ view }) => (
    <Await fallback={<Skeleton className="h-64 rounded-xl" />} resolve={view}>
      {(state) =>
        state.organizations.length ? (
          <SelectOrganization
            oauth={state.oauth}
            organizations={state.organizations}
          />
        ) : (
          <NoOrganization oauth={state.oauth} platform={state.platform} />
        )
      }
    </Await>
  ));

function NoOrganization({
  oauth,
  platform,
}: {
  oauth: boolean;
  platform: boolean;
}) {
  const { navigate } = useRouter();
  const agentLink = useAgentLink();
  const opening = oauth && !platform;

  useEffect(() => {
    if (opening) {
      navigate({ to: `/welcome${agentRequest()}`, replace: true });
    }
  }, [navigate, opening]);

  if (opening) {
    return (
      <AuthHeading title={m.auth_welcome_heading()}>
        <span className="inline-flex items-center gap-2">
          <Spinner />
          {m.auth_organization_naming()}
        </span>
      </AuthHeading>
    );
  }
  return (
    <>
      <AuthHeading
        title={platform ? m.auth_organization_none() : m.auth_no_access()}
      >
        {m.auth_organization_none_detail()}
      </AuthHeading>
      {platform ? (
        <Button nativeButton={false} render={<Link to="/platform" />}>
          {m.auth_organization_platform()}
        </Button>
      ) : null}
      <Button
        nativeButton={false}
        render={<Link to={agentLink("/welcome")} />}
        variant={platform ? "outline" : "default"}
      >
        {m.auth_organization_store()}
      </Button>
      <Button
        nativeButton={false}
        render={<Link to={agentLink("/signin")} />}
        variant="outline"
      >
        <Undo2Icon data-icon="inline-start" />
        {m.auth_back_to_sign_in()}
      </Button>
    </>
  );
}

function SelectOrganization({
  oauth,
  organizations,
}: {
  oauth: boolean;
  organizations: { id: string; name: string }[];
}) {
  const [error, setError] = useState<string>();
  const [chosen, setChosen] = useState<string>();
  const [isPending, startTransition] = useTransition();

  const choose = (organizationId: string) => {
    setError(undefined);
    setChosen(organizationId);
    startTransition(async () => {
      const { error: switchFailure } = await authClient.organization.setActive({
        organizationId,
      });
      if (switchFailure) {
        setError(switchFailure.message ?? m.auth_organization_failed());
        return;
      }
      if (!oauth) {
        window.location.replace(localized("/"));
        return;
      }
      const { data, error: failure } = await authClient.oauth2.continue({
        postLogin: true,
      });
      if (failure) {
        setError(failure.message ?? m.auth_authorize_failed());
        return;
      }
      window.location.assign(data.url);
    });
  };

  return (
    <div className="flex flex-col gap-6">
      <AuthHeading title={m.auth_organization_heading()}>
        {oauth ? m.auth_organization_app() : m.auth_organization_open()}
      </AuthHeading>

      <ul className="flex flex-col gap-2">
        {organizations.map(({ id, name }) => (
          <li key={id}>
            <Button
              className="h-auto w-full justify-start gap-3 py-3"
              disabled={isPending}
              onClick={() => choose(id)}
              variant="outline"
            >
              <Logo className="size-8! shrink-0" />
              <span className="grid flex-1 text-left leading-tight">
                <span className="truncate font-semibold">{name}</span>
                <span className="text-muted-foreground truncate text-xs">
                  {m.common_back_office()}
                </span>
              </span>
              {isPending && chosen === id ? (
                <Spinner className="size-4" />
              ) : (
                <ChevronRightIcon aria-hidden="true" className="size-4" />
              )}
            </Button>
          </li>
        ))}
      </ul>

      {error ? (
        <p aria-live="polite" className="text-destructive text-sm" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
