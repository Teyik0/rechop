import { ParaglideMessage } from "@inlang/paraglide-js-react";
import { Await, defineRoute, useLocale } from "@teyik0/furin";
import { Link } from "@teyik0/furin/link";
import { t } from "elysia";
import { BotIcon, CheckIcon, PencilIcon } from "lucide-react";
import { useState, useTransition } from "react";

import { authLink, AuthPanel } from "../../../components/auth-panel";
import { authClient } from "../../../lib/auth";
import { useSearch } from "../../../lib/sign-in";
import { ghost, solid } from "../../../lib/styles";
import { m } from "../../../paraglide/messages";
import { AGENT_PERKS, SCOPES } from "./constants";

export const route = defineRoute("/(auth)/consent/")
  .config({
    mode: "isr",
    revalidate: 3600,
    query: t.Object({
      client_id: t.Optional(t.String()),
      redirect_uri: t.Optional(t.String()),
      scope: t.Optional(t.String()),
    }),
  })
  .requestLoader(async ({ headers, query }): Promise<{ view: View }> => {
    const fetchOptions = { headers: { cookie: headers.get("cookie") ?? "" } };
    const { data: session, error } = await authClient.getSession({
      query: { disableCookieCache: true },
      fetchOptions,
    });
    if (error) {
      throw new Error(error.message);
    }
    if (!session) {
      return { view: { kind: "signin" } };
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
        clientName: data?.client_name,
        kind: "consent",
        redirectHost: query.redirect_uri && hostOf(query.redirect_uri),
        scopes: (query.scope ?? "").split(" ").filter(Boolean),
        verified: !unknownClient && (clientId?.startsWith("https://") ?? false),
      },
    };
  })
  .head(() => ({
    meta: [
      { title: m.auth_consent_meta_title() },
      { name: "description", content: m.auth_consent_meta_description() },
      { name: "robots", content: "noindex" },
    ],
  }))
  .page(({ view }) => (
    <Await
      fallback={
        <AuthPanel perks={AGENT_PERKS} title={TITLE}>
          <p className="text-mute">{m.auth_loading()}</p>
        </AuthPanel>
      }
      resolve={view}
    >
      {(state) =>
        state.kind === "signin" ? <SignInFirst /> : <Consent {...state} />
      }
    </Await>
  ));

interface ConsentDetails {
  clientHost?: string;
  clientName?: string;
  kind: "consent";
  redirectHost?: string;
  scopes: string[];
  verified: boolean;
}

type View = ConsentDetails | { kind: "signin" };

const TITLE = (
  <ParaglideMessage
    markup={{ em: ({ children }) => <em>{children}</em> }}
    message={m.auth_consent_title}
  />
);

const hostOf = (value: string) =>
  URL.canParse(value) ? new URL(value).host || value : value;

function SignInFirst() {
  const locale = useLocale();
  const search = useSearch();
  return (
    <AuthPanel perks={AGENT_PERKS} title={TITLE}>
      <header>
        <h2>{m.auth_consent_expired_title()}</h2>
        <p>{m.auth_consent_expired_text()}</p>
      </header>
      <a className={solid} href={`/${locale}/sign-in${search}`}>
        {m.auth_consent_sign_in()}
      </a>
    </AuthPanel>
  );
}

function Consent({
  clientHost,
  clientName = m.auth_consent_default_client(),
  redirectHost,
  scopes,
  verified,
}: ConsentDetails) {
  const [error, setError] = useState<string>();
  const [pending, startTransition] = useTransition();

  const decide = (accept: boolean) =>
    startTransition(async () => {
      setError(undefined);
      const { data, error: failure } = await authClient.oauth2.consent({
        accept,
      });
      if (failure) {
        setError(m.auth_consent_failed());
        return;
      }
      window.location.assign(data.url);
    });

  return (
    <AuthPanel perks={AGENT_PERKS} title={TITLE}>
      <header>
        <h2>{m.auth_consent_authorize({ client: clientName })}</h2>
        <p>{m.auth_consent_intro()}</p>
      </header>
      <div className="border-line grid gap-4 border bg-white p-4">
        <div className="flex items-center gap-3">
          <span className="bg-ink text-soft grid size-10 shrink-0 place-items-center">
            <BotIcon aria-hidden="true" className="size-5" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate font-medium">{clientName}</span>
            <span
              className="text-mute block truncate text-[13px]"
              translate="no"
            >
              {clientHost}
            </span>
          </span>
          <span
            className={`text-label shrink-0 uppercase ${verified ? "text-leaf" : "text-mute"}`}
          >
            {verified ? m.auth_consent_verified() : m.auth_consent_unverified()}
          </span>
        </div>
        <p className="text-mute text-[13px]">
          {verified
            ? m.auth_consent_verified_detail({ host: clientHost ?? "" })
            : m.auth_consent_unverified_detail()}
        </p>
        <div>
          <p className="text-label text-mute uppercase">
            {m.auth_consent_scopes()}
          </p>
          <ul className="mt-2.5 grid gap-2">
            {scopes.map((scope) => (
              <li className="flex items-start gap-2.5" key={scope}>
                {scope === "shop:write" ? (
                  <PencilIcon
                    aria-hidden="true"
                    className="text-ochre mt-1 size-4 shrink-0"
                  />
                ) : (
                  <CheckIcon
                    aria-hidden="true"
                    className="text-leaf mt-1 size-4 shrink-0"
                  />
                )}
                <span>{SCOPES[scope]?.() ?? scope}</span>
              </li>
            ))}
          </ul>
        </div>
        {redirectHost ? (
          <p className="border-line flex justify-between gap-3 border-t pt-3 text-[13px]">
            <span className="text-mute">{m.auth_consent_redirect()}</span>
            <span className="truncate" translate="no">
              {redirectHost}
            </span>
          </p>
        ) : null}
      </div>
      <p className="text-mute text-[13px]">
        <ParaglideMessage
          markup={{
            link: ({ children }) => (
              <Link className={authLink} hash="assistants" to="/account">
                {children}
              </Link>
            ),
          }}
          message={m.auth_consent_notice}
        />
      </p>
      {error ? (
        <p aria-live="polite" className="text-ember text-[13px]" role="alert">
          {error}
        </p>
      ) : null}
      <div className="grid gap-2">
        <button
          className={solid}
          disabled={pending}
          onClick={() => decide(true)}
          type="button"
        >
          {pending
            ? m.auth_consent_pending()
            : m.auth_consent_authorize({ client: clientName })}
        </button>
        <button
          className={ghost}
          disabled={pending}
          onClick={() => decide(false)}
          type="button"
        >
          {m.auth_consent_deny()}
        </button>
      </div>
    </AuthPanel>
  );
}
