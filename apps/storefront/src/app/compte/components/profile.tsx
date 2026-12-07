import { useRouter } from "@teyik0/furin/link";
import type { ComponentProps } from "react";
import { useActionState, useState } from "react";

import { authClient } from "../../../lib/auth";
import { field, solid, textLink } from "../../../lib/styles";
import { Deferred, Failure, Row, Value } from "./row";

export function Profile({
  email,
  emailVerified,
  hasPassword,
  name,
}: {
  email: string;
  emailVerified: boolean;
  hasPassword: Promise<boolean>;
  name: string;
}) {
  return (
    <div className="border-ink border-t">
      <NameRow name={name} />
      <EmailRow email={email} verified={emailVerified} />
      <Deferred
        fallback={
          <div aria-busy="true">
            <Row label="Mot de passe">
              <Value>
                <span className="bg-line/60 inline-block h-4 w-24 animate-pulse align-middle" />
              </Value>
            </Row>
          </div>
        }
        resolve={hasPassword}
      >
        {(has) => <PasswordRow email={email} hasPassword={has} />}
      </Deferred>
    </div>
  );
}

function NameRow({ name }: { name: string }) {
  const { refresh } = useRouter();
  const [editing, setEditing] = useState(false);
  return (
    <Row label="Nom">
      {editing ? (
        <EditForm
          field={{
            "aria-label": "Nom",
            autoComplete: "name",
            defaultValue: name,
            pattern: ".*\\S.*",
            title: "Saisissez votre nom.",
          }}
          onCancel={() => setEditing(false)}
          save={async (value) => {
            const { error } = await authClient.updateUser({ name: value });
            if (error) {
              return error.message || "Enregistrement impossible. Réessayez.";
            }
            await refresh();
            setEditing(false);
          }}
          submit="Enregistrer"
        />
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
  const [sentTo, setSentTo] = useState<string>();
  return (
    <Row label="E-mail">
      {editing ? (
        <EditForm
          field={{
            "aria-label": "Nouvelle adresse e-mail",
            autoComplete: "email",
            placeholder: "nouvelle@adresse.fr",
            spellCheck: false,
            type: "email",
          }}
          onCancel={() => setEditing(false)}
          save={async (newEmail) => {
            const { error } = await authClient.changeEmail({
              newEmail,
              callbackURL: `${window.location.origin}/compte`,
            });
            if (error) {
              return error.message || "Envoi impossible. Réessayez.";
            }
            setSentTo(newEmail);
            setEditing(false);
          }}
          submit="Envoyer le lien"
        />
      ) : (
        <>
          <Value
            note={
              (sentTo && (
                <span role="status">
                  Ouvrez le lien envoyé à {email} pour passer à {sentTo}.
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

function EditForm({
  field: props,
  onCancel,
  save,
  submit,
}: {
  field: ComponentProps<"input">;
  onCancel: () => void;
  save: (value: string) => Promise<string | undefined>;
  submit: string;
}) {
  const [state, action, pending] = useActionState<
    { draft?: string; error?: string },
    FormData
  >(async (_, form) => {
    const draft = String(form.get("value"));
    const error = await save(draft);
    return error ? { draft, error } : {};
  }, {});
  return (
    <form
      action={action}
      className="col-span-2 flex flex-wrap items-center gap-2.5"
    >
      <input
        {...props}
        className={`${field} w-80`}
        defaultValue={state.draft ?? props.defaultValue}
        name="value"
        required
      />
      <button className={solid} disabled={pending} type="submit">
        {submit}
      </button>
      <button className={textLink} onClick={onCancel} type="button">
        Annuler
      </button>
      {state.error && !pending ? <Failure>{state.error}</Failure> : null}
    </form>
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
      return { error: error.message || "Envoi impossible. Réessayez." };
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
        {state.error && !pending ? <Failure>{state.error}</Failure> : null}
      </form>
    </Row>
  );
}
