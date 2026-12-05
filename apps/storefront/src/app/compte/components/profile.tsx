import { useRouter } from "@teyik0/furin/link";
import { useActionState, useState } from "react";

import { authClient } from "../../../lib/api";
import { field, solid, textLink } from "../../../lib/styles";
import { Failure, Row, Value } from "./row";

export function Profile({
  email,
  emailVerified,
  hasPassword,
  name,
}: {
  email: string;
  emailVerified: boolean;
  hasPassword: boolean;
  name: string;
}) {
  return (
    <section className="scroll-mt-16" id="profil">
      <h2 className="text-title mb-7">Profil</h2>
      <div className="border-ink border-t">
        <NameRow name={name} />
        <EmailRow email={email} verified={emailVerified} />
        <PasswordRow email={email} hasPassword={hasPassword} />
      </div>
    </section>
  );
}

function NameRow({ name }: { name: string }) {
  const { refresh } = useRouter();
  const [editing, setEditing] = useState(false);
  const [error, save, pending] = useActionState<string | undefined, FormData>(
    async (_, form) => {
      const { error: failure } = await authClient.updateUser({
        name: String(form.get("name")),
      });
      if (failure) {
        return failure.message ?? "Enregistrement impossible. Réessayez.";
      }
      await refresh();
      setEditing(false);
    },
    undefined,
  );
  return (
    <Row label="Nom">
      {editing ? (
        <form
          action={save}
          className="col-span-2 flex flex-wrap items-center gap-2.5"
        >
          <input
            aria-label="Nom"
            autoComplete="name"
            className={`${field} w-80`}
            defaultValue={name}
            name="name"
            pattern=".*\S.*"
            required
            title="Saisissez votre nom."
          />
          <button className={solid} disabled={pending} type="submit">
            Enregistrer
          </button>
          <button
            className={textLink}
            onClick={() => setEditing(false)}
            type="button"
          >
            Annuler
          </button>
          {error ? <Failure>{error}</Failure> : null}
        </form>
      ) : (
        <>
          <Value>{name}</Value>
          <button
            className={textLink}
            onClick={() => setEditing(true)}
            type="button"
          >
            Modifier
          </button>
        </>
      )}
    </Row>
  );
}

function EmailRow({ email, verified }: { email: string; verified: boolean }) {
  const [editing, setEditing] = useState(false);
  const [state, send, pending] = useActionState<
    { error?: string; sentTo?: string },
    FormData
  >(async (_, form) => {
    const newEmail = String(form.get("email"));
    const { error } = await authClient.changeEmail({
      newEmail,
      callbackURL: `${window.location.origin}/compte`,
    });
    if (error) {
      return { error: error.message ?? "Envoi impossible. Réessayez." };
    }
    setEditing(false);
    return { sentTo: newEmail };
  }, {});
  return (
    <Row label="E-mail">
      {editing ? (
        <form
          action={send}
          className="col-span-2 flex flex-wrap items-center gap-2.5"
        >
          <input
            aria-label="Nouvelle adresse e-mail"
            autoComplete="email"
            className={`${field} w-80`}
            name="email"
            placeholder="nouvelle@adresse.fr"
            required
            spellCheck={false}
            type="email"
          />
          <button className={solid} disabled={pending} type="submit">
            Envoyer le lien
          </button>
          <button
            className={textLink}
            onClick={() => setEditing(false)}
            type="button"
          >
            Annuler
          </button>
          {state.error ? <Failure>{state.error}</Failure> : null}
        </form>
      ) : (
        <>
          <Value
            note={
              (state.sentTo && (
                <span role="status">
                  Ouvrez le lien envoyé à {email} pour passer à {state.sentTo}.
                </span>
              )) ||
              (verified ? (
                <span className="text-leaf">Adresse vérifiée</span>
              ) : (
                "Adresse non vérifiée"
              ))
            }
          >
            <span translate="no">{email}</span>
          </Value>
          <button
            className={textLink}
            onClick={() => setEditing(true)}
            type="button"
          >
            Modifier
          </button>
        </>
      )}
    </Row>
  );
}

function PasswordRow({
  email,
  hasPassword,
}: {
  email: string;
  hasPassword: boolean;
}) {
  const [state, send, pending] = useActionState<{
    error?: string;
    sent?: boolean;
  }>(async () => {
    const { error } = await authClient.requestPasswordReset({
      email,
      redirectTo: `${window.location.origin}/reinitialiser-mot-de-passe`,
    });
    if (error) {
      return { error: error.message ?? "Envoi impossible. Réessayez." };
    }
    return { sent: true };
  }, {});
  return (
    <Row label="Mot de passe">
      <Value
        note={
          (state.sent && <span role="status">Lien envoyé à {email}.</span>) ||
          (hasPassword
            ? "Recevez un lien par e-mail pour le modifier."
            : "Vous vous connectez avec Google ou par e-mail.")
        }
      >
        {hasPassword ? "••••••••••" : "Aucun"}
      </Value>
      <form action={send} className="grid justify-items-end gap-1.5">
        <button className={textLink} disabled={pending} type="submit">
          {hasPassword ? "Modifier" : "Définir"}
        </button>
        {state.error ? <Failure>{state.error}</Failure> : null}
      </form>
    </Row>
  );
}
