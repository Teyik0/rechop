import { Await, defineRoute } from "@teyik0/furin";
import { t } from "elysia";
import { BotIcon, CheckIcon, PencilIcon } from "lucide-react";
import { useState, useTransition } from "react";

import { authLink, AuthPanel } from "../../../components/auth-panel";
import { authClient } from "../../../lib/auth";
import { useSearch } from "../../../lib/sign-in";
import { ghost, solid } from "../../../lib/styles";
import { AGENT_PERKS, SCOPES } from "./constants";

export const route = defineRoute("/(auth)/autorisation/")
  .config({
    mode: "ssg",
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
        clientName: data?.client_name ?? "Assistant",
        kind: "consent",
        redirectHost: query.redirect_uri && hostOf(query.redirect_uri),
        scopes: (query.scope ?? "").split(" ").filter(Boolean),
        verified: !unknownClient && (clientId?.startsWith("https://") ?? false),
      },
    };
  })
  .head(() => ({
    meta: [
      { title: "Autoriser un assistant — Spice World" },
      {
        name: "description",
        content: "Autorisez un assistant à accéder à votre compte Spice World.",
      },
      { name: "robots", content: "noindex" },
    ],
  }))
  .page(({ view }) => (
    <Await
      fallback={
        <AuthPanel perks={AGENT_PERKS} title={TITLE}>
          <p className="text-mute">Chargement…</p>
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
  clientName: string;
  kind: "consent";
  redirectHost?: string;
  scopes: string[];
  verified: boolean;
}

type View = ConsentDetails | { kind: "signin" };

const TITLE = (
  <>
    Autoriser <em>votre assistant.</em>
  </>
);

const hostOf = (value: string) =>
  URL.canParse(value) ? new URL(value).host || value : value;

function SignInFirst() {
  const search = useSearch();
  return (
    <AuthPanel perks={AGENT_PERKS} title={TITLE}>
      <header>
        <h2>Session expirée</h2>
        <p>Connectez-vous pour autoriser cet assistant.</p>
      </header>
      <a className={solid} href={`/connexion${search}`}>
        Se connecter
      </a>
    </AuthPanel>
  );
}

function Consent({
  clientHost,
  clientName,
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
        setError(
          "L’autorisation a échoué. Relancez la connexion depuis votre assistant.",
        );
        return;
      }
      window.location.assign(data.url);
    });

  return (
    <AuthPanel perks={AGENT_PERKS} title={TITLE}>
      <header>
        <h2>Autoriser {clientName}</h2>
        <p>Cet assistant demande l’accès à votre compte Spice World.</p>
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
            {verified ? "Domaine vérifié" : "Non vérifié"}
          </span>
        </div>
        <p className="text-mute text-[13px]">
          {verified
            ? `Spice World a lu la fiche de cet assistant sur ${clientHost}.`
            : "Ce nom est fourni par l’assistant, Spice World ne l’a pas vérifié."}
        </p>
        <div>
          <p className="text-label text-mute uppercase">Il pourra</p>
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
                <span>{SCOPES[scope] ?? scope}</span>
              </li>
            ))}
          </ul>
        </div>
        {redirectHost ? (
          <p className="border-line flex justify-between gap-3 border-t pt-3 text-[13px]">
            <span className="text-mute">Revient vers</span>
            <span className="truncate" translate="no">
              {redirectHost}
            </span>
          </p>
        ) : null}
      </div>
      <p className="text-mute text-[13px]">
        Autorisez seulement si vous avez lancé cette connexion. Vous pourrez
        retirer cet accès à tout moment depuis{" "}
        <a className={authLink} href="/compte#assistants">
          votre compte
        </a>
        .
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
          {pending ? "Autorisation…" : `Autoriser ${clientName}`}
        </button>
        <button
          className={ghost}
          disabled={pending}
          onClick={() => decide(false)}
          type="button"
        >
          Refuser
        </button>
      </div>
    </AuthPanel>
  );
}
