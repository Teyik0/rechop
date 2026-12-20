import type { UnwrapSchema } from "elysia";
import { t } from "elysia";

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

const signUpBody = (m: AuthMessages) =>
  t.Object({
    name: t.String({ pattern: "\\S", error: m.nameMissing }),
    email: t.String({ format: "email", error: m.emailInvalid }),
    password: t.String({ minLength: 8, error: m.passwordTooShort }),
  });
const validators = byLocale((m) => standardSchema(signUpBody(m)));

interface SignUpFormProps {
  action: (
    values: UnwrapSchema<ReturnType<typeof signUpBody>>,
  ) => Promise<string | undefined>;
  fixedEmail?: string;
  locale?: Locale;
  submitLabel?: string;
}

export function SignUpForm({
  action,
  fixedEmail,
  locale = "en",
  submitLabel,
}: SignUpFormProps) {
  const m = authMessages[locale];
  const [{ error }, onSubmit] = useActionResult(action);
  const form = useAppForm({
    defaultValues: { name: "", email: fixedEmail ?? "", password: "" },
    validators: { onSubmit: validators[locale] },
    onSubmit,
    onSubmitInvalid: focusFirstError,
  });

  return (
    <form action={submitOnce(form)} noValidate>
      <FieldGroup>
        <form.AppField name="name">
          {(field) => (
            <field.TextField
              autoComplete="name"
              label={m.name}
              placeholder={m.namePlaceholder}
            />
          )}
        </form.AppField>
        <form.AppField name="email">
          {(field) => (
            <field.TextField
              autoComplete="email"
              label={m.email}
              placeholder={m.emailPlaceholder}
              readOnly={fixedEmail !== undefined}
              spellCheck={false}
              type="email"
            />
          )}
        </form.AppField>
        <form.AppField name="password">
          {(field) => (
            <field.TextField
              autoComplete="new-password"
              description={m.passwordHint}
              label={m.password}
              type="password"
            />
          )}
        </form.AppField>
        {error ? <FieldError>{error}</FieldError> : null}
        <SubmitButton>{submitLabel ?? m.signUp}</SubmitButton>
      </FieldGroup>
    </form>
  );
}
