import { getLocale } from "@teyik0/furin";
import { useRouter } from "@teyik0/furin/link";
import type { ComponentProps } from "react";
import { useActionState, useState } from "react";

import { authClient } from "../../../lib/auth";
import { field, solid, textLink } from "../../../lib/styles";
import { m } from "../../../paraglide/messages";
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
            <Row label={m.account_password()}>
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
    <Row label={m.account_name()}>
      {editing ? (
        <EditForm
          field={{
            "aria-label": m.account_name(),
            autoComplete: "name",
            defaultValue: name,
            pattern: ".*\\S.*",
            title: m.account_name_title(),
          }}
          onCancel={() => setEditing(false)}
          save={async (value) => {
            const { error } = await authClient.updateUser({ name: value });
            if (error) {
              return error.message || m.account_save_failed();
            }
            await refresh();
            setEditing(false);
          }}
          submit={m.account_save()}
        />
      ) : (
        <>
          <Value>{name}</Value>
          <button
            className={textLink}
            onClick={() => setEditing(true)}
            type="button"
          >
            {m.account_edit()}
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
    <Row label={m.account_email()}>
      {editing ? (
        <EditForm
          field={{
            "aria-label": m.account_email_new(),
            autoComplete: "email",
            placeholder: m.account_email_placeholder(),
            spellCheck: false,
            type: "email",
          }}
          onCancel={() => setEditing(false)}
          save={async (newEmail) => {
            const { error } = await authClient.changeEmail({
              newEmail,
              callbackURL: `${window.location.origin}/${getLocale()}/account`,
            });
            if (error) {
              return error.message || m.account_send_failed();
            }
            setSentTo(newEmail);
            setEditing(false);
          }}
          submit={m.account_email_send_link()}
        />
      ) : (
        <>
          <Value
            note={
              (sentTo && (
                <span role="status">
                  {m.account_email_sent({ email, newEmail: sentTo })}
                </span>
              )) ||
              (verified ? (
                <span className="text-leaf">{m.account_email_verified()}</span>
              ) : (
                m.account_email_unverified()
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
            {m.account_edit()}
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
        {m.account_cancel()}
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
      redirectTo: `${window.location.origin}/${getLocale()}/reset-password`,
    });
    if (error) {
      return { error: error.message || m.account_send_failed() };
    }
    return { sent: true };
  }, {});
  return (
    <Row label={m.account_password()}>
      <Value
        note={
          (state.sent && (
            <span role="status">{m.account_password_sent({ email })}</span>
          )) ||
          (hasPassword
            ? m.account_password_hint()
            : m.account_password_none_hint())
        }
      >
        {hasPassword ? "••••••••••" : m.account_password_none()}
      </Value>
      <form action={send} className="grid justify-items-end gap-1.5">
        <button className={textLink} disabled={pending} type="submit">
          {hasPassword ? m.account_edit() : m.account_password_set()}
        </button>
        {state.error && !pending ? <Failure>{state.error}</Failure> : null}
      </form>
    </Row>
  );
}
