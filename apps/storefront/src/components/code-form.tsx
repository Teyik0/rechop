import { focusFirstError, submitOnce } from "@rechop/ui/components/form";
import { standardSchema } from "@rechop/ui/lib/schema";
import { t } from "elysia";
import type { ReactNode } from "react";
import { useMemo, useState } from "react";

import { textLink } from "../lib/styles";
import { m } from "../paraglide/messages";
import type { Locale } from "../paraglide/runtime";
import { getLocale } from "../paraglide/runtime";
import { SubmitButton, useAppForm } from "./form";

export const emailField = (locale: Locale) =>
  t.String({ format: "email", error: m.auth_email_error({}, { locale }) });

export const passwordField = (locale: Locale) =>
  t.String({
    minLength: 8,
    maxLength: 128,
    error: m.auth_password_error({}, { locale }),
  });

export const nameField = (locale: Locale) =>
  t.String({
    minLength: 1,
    maxLength: 100,
    pattern: "\\S",
    error: m.auth_name_error({}, { locale }),
  });

const codeField = (locale: Locale) =>
  t.String({
    pattern: "^\\s*([0-9]\\s*){6}$",
    error: m.auth_code_error({}, { locale }),
  });

export function Refusal({ children }: { children: ReactNode }) {
  return children ? (
    <p className="text-ember text-[13px]" role="alert">
      {children}
    </p>
  ) : null;
}

export function CodeForm({
  email,
  newPassword = false,
  onBack,
  other = m.auth_code_other_email(),
  resend,
  submit,
  verify,
}: {
  email: string;
  newPassword?: boolean;
  onBack?: () => void;
  other?: string;
  resend?: () => Promise<string | undefined>;
  submit: string;
  verify: (typed: {
    code: string;
    password: string;
  }) => Promise<string | undefined>;
}) {
  const locale = getLocale();
  const schema = useMemo(
    () =>
      standardSchema(
        t.Object({
          code: codeField(locale),
          password: newPassword ? passwordField(locale) : t.String(),
        }),
      ),
    [locale, newPassword],
  );
  const [error, setError] = useState<string>();
  const [again, setAgain] = useState<"sending" | "sent">();
  const form = useAppForm({
    defaultValues: { code: "", password: "" },
    validators: { onSubmit: schema },
    onSubmitInvalid: focusFirstError,
    onSubmit: async ({ value }) => setError(await verify(value)),
  });
  return (
    <form {...submitOnce(form)} className="grid gap-5" noValidate>
      <form.AppField name="code">
        {(field) => (
          <field.TextField
            autoComplete="one-time-code"
            autoFocus
            className="text-center text-lg tracking-[0.4em] tabular-nums"
            hint={m.auth_code_hint({ email })}
            inputMode="numeric"
            label={m.auth_code_label()}
            maxLength={12}
          />
        )}
      </form.AppField>
      {newPassword ? (
        <form.AppField name="password">
          {(field) => (
            <field.TextField
              autoComplete="new-password"
              hint={m.auth_password_hint()}
              label={m.auth_new_password_label()}
              type="password"
            />
          )}
        </form.AppField>
      ) : null}
      <Refusal>{error}</Refusal>
      <SubmitButton>{submit}</SubmitButton>
      <p className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2">
        {resend ? (
          <button
            className={textLink}
            disabled={again === "sending"}
            onClick={async () => {
              setAgain("sending");
              const refused = await resend();
              setError(refused);
              setAgain(refused ? undefined : "sent");
            }}
            type="button"
          >
            {m.auth_code_resend()}
          </button>
        ) : null}
        {again === "sent" ? (
          <span className="text-mute text-[13px]" role="status">
            {m.auth_code_resent()}
          </span>
        ) : null}
        {onBack ? (
          <button className={textLink} onClick={onBack} type="button">
            {other}
          </button>
        ) : null}
      </p>
    </form>
  );
}
