import type { ReactNode } from "react";
import type { Static } from "typebox";
import { Type } from "typebox";

import type { AuthMessages, Locale } from "../lib/auth-messages";
import { authMessages, byLocale } from "../lib/auth-messages";
import { standardSchema } from "../lib/schema";
import { FieldError, FieldGroup } from "./field";
import {
  focusFirstError,
  SubmitButton,
  submitOnce,
  useActionResult,
  useAppForm,
} from "./form";

const signInBody = (m: AuthMessages) =>
  Type.Object({
    email: Type.String({ format: "email", error: m.emailInvalid }),
    password: Type.String({ minLength: 1, error: m.passwordMissing }),
    rememberMe: Type.Boolean(),
  });
const validators = byLocale((m) => standardSchema(signInBody(m)));

interface SignInFormProps {
  action: (
    values: Static<ReturnType<typeof signInBody>>,
  ) => Promise<string | undefined>;
  defaultEmail?: string;
  forgotPassword?: ReactNode;
  locale?: Locale;
}

export function SignInForm({
  action,
  defaultEmail = "",
  forgotPassword,
  locale = "en",
}: SignInFormProps) {
  const m = authMessages[locale];
  const [{ error }, onSubmit] = useActionResult(action);
  const form = useAppForm({
    defaultValues: { email: defaultEmail, password: "", rememberMe: true },
    validators: { onSubmit: validators[locale] },
    onSubmit,
    onSubmitInvalid: focusFirstError,
  });

  return (
    <form action={submitOnce(form)} noValidate>
      <FieldGroup>
        <form.AppField name="email">
          {(field) => (
            <field.TextField
              autoComplete="email"
              label={m.email}
              placeholder={m.emailPlaceholder}
              spellCheck={false}
              type="email"
            />
          )}
        </form.AppField>
        <form.AppField name="password">
          {(field) => (
            <field.TextField
              autoComplete="current-password"
              label={m.password}
              labelEnd={forgotPassword}
              type="password"
            />
          )}
        </form.AppField>
        <form.AppField name="rememberMe">
          {(field) => <field.CheckboxField label={m.rememberMe} />}
        </form.AppField>
        {error ? <FieldError>{error}</FieldError> : null}
        <SubmitButton>{m.signIn}</SubmitButton>
      </FieldGroup>
    </form>
  );
}
