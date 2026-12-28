import type { Customer } from "@rechop/sdk";
import type { ComponentProps } from "react";
import { useActionState, useState } from "react";

import { CodeForm } from "../../../components/code-form";
import { useShopper } from "../../../components/shopper";
import { accountError } from "../../../lib/sign-in";
import { field, solid, textLink } from "../../../lib/styles";
import { m } from "../../../paraglide/messages";
import { getLocale } from "../../../paraglide/runtime";
import { Action, Failure, Row, Value } from "./row";

export function Profile({
  customer,
  onSecured,
}: {
  customer: Customer;
  onSecured: () => void;
}) {
  return (
    <div className="border-ink border-t">
      <NameRow name={customer.name} />
      <Row label={m.account_email()}>
        <Value
          note={<span className="text-leaf">{m.account_email_verified()}</span>}
        >
          <span translate="no">{customer.email}</span>
        </Value>
      </Row>
      <PasswordRow customer={customer} onSecured={onSecured} />
      {customer.google ? <GoogleRow onSecured={onSecured} /> : null}
    </div>
  );
}

function NameRow({ name }: { name: string | null }) {
  const { rechop } = useShopper();
  const [editing, setEditing] = useState(false);
  return (
    <Row label={m.account_name()}>
      {editing ? (
        <EditForm
          field={{
            "aria-label": m.account_name(),
            autoComplete: "name",
            defaultValue: name ?? "",
            maxLength: 100,
            pattern: ".*\\S.*",
            title: m.account_name_title(),
          }}
          onCancel={() => setEditing(false)}
          save={async (value) => {
            const { error } = await rechop.account.update({
              name: value.trim(),
            });
            if (error) {
              return accountError(error);
            }
            setEditing(false);
          }}
          submit={m.account_save()}
        />
      ) : (
        <>
          <Value>
            {name ?? <span className="text-mute">{m.account_name_none()}</span>}
          </Value>
          <button
            className={textLink}
            onClick={() => setEditing(true)}
            type="button"
          >
            {name ? m.account_edit() : m.account_name_add()}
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
  customer: { email, hasPassword },
  onSecured,
}: {
  customer: Customer;
  onSecured: () => void;
}) {
  const { rechop } = useShopper();
  const [step, setStep] = useState<"code" | "done">();
  const send = async () => {
    const { error } = await rechop.account.sendCode(
      email,
      "password",
      getLocale(),
    );
    return error ? accountError(error) : undefined;
  };
  if (step === "code") {
    return (
      <Row label={m.account_password()}>
        <div className="col-span-2 grid max-w-[420px] gap-4">
          <p className="text-mute text-[13px]">{m.account_password_effect()}</p>
          <CodeForm
            email={email}
            newPassword
            onBack={() => setStep(undefined)}
            other={m.account_cancel()}
            resend={send}
            submit={m.account_save()}
            verify={async ({ code, password }) => {
              const { error } = await rechop.account.resetPassword({
                email,
                code,
                password,
              });
              if (error) {
                return accountError(error);
              }
              setStep("done");
              onSecured();
            }}
          />
        </div>
      </Row>
    );
  }
  return (
    <Row label={m.account_password()}>
      <Value
        note={
          (step === "done" && (
            <span className="text-leaf" role="status">
              {m.account_password_saved()}
            </span>
          )) ||
          (hasPassword
            ? m.account_password_hint()
            : m.account_password_none_hint())
        }
      >
        {hasPassword ? "••••••••••" : m.account_password_none()}
      </Value>
      <Action
        className={textLink}
        run={async () => {
          const refused = await send();
          if (!refused) {
            setStep("code");
          }
          return refused;
        }}
      >
        {hasPassword ? m.account_edit() : m.account_password_set()}
      </Action>
    </Row>
  );
}

function GoogleRow({ onSecured }: { onSecured: () => void }) {
  const { rechop } = useShopper();
  return (
    <Row label={m.account_google()}>
      <Value note={m.account_google_hint()}>{m.account_google_linked()}</Value>
      <Action
        className={textLink}
        run={async () => {
          const { error } = await rechop.account.unlinkGoogle();
          if (error) {
            return accountError(error);
          }
          onSecured();
        }}
      >
        {m.account_google_unlink()}
      </Action>
    </Row>
  );
}
