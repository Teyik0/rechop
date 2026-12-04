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

const signUpBody = (m: AuthMessages) =>
  Type.Object({
    name: Type.String({ pattern: "\\S", error: m.nameMissing }),
    email: Type.String({ format: "email", error: m.emailInvalid }),
    password: Type.String({ minLength: 8, error: m.passwordTooShort }),
  });
const validators = byLocale((m) => standardSchema(signUpBody(m)));

interface SignUpFormProps {
  action: (
    values: Static<ReturnType<typeof signUpBody>>,
  ) => Promise<string | undefined>;
  locale?: Locale;
}

export function SignUpForm({ action, locale = "en" }: SignUpFormProps) {
  const m = authMessages[locale];
  const [{ error }, onSubmit] = useActionResult(action);
  const form = useAppForm({
    defaultValues: { name: "", email: "", password: "" },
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
        <SubmitButton>{m.signUp}</SubmitButton>
      </FieldGroup>
    </form>
  );
}
