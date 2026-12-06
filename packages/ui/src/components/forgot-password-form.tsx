import type { UnwrapSchema } from "elysia";
import { t } from "elysia";

import type { AuthMessages, Locale } from "../lib/auth-messages";
import { authMessages, byLocale } from "../lib/auth-messages";
import { standardSchema } from "../lib/schema";
import { FieldDescription, FieldError, FieldGroup } from "./field";
import {
  focusFirstError,
  SubmitButton,
  submitOnce,
  useActionResult,
  useAppForm,
} from "./form";

const forgotPasswordBody = (m: AuthMessages) =>
  t.Object({
    email: t.String({ format: "email", error: m.emailInvalid }),
  });
const validators = byLocale((m) => standardSchema(forgotPasswordBody(m)));

interface ForgotPasswordFormProps {
  action: (
    values: UnwrapSchema<ReturnType<typeof forgotPasswordBody>>,
  ) => Promise<string | undefined>;
  locale?: Locale;
}

export function ForgotPasswordForm({
  action,
  locale = "en",
}: ForgotPasswordFormProps) {
  const m = authMessages[locale];
  const [{ done, error }, onSubmit] = useActionResult(action);
  const form = useAppForm({
    defaultValues: { email: "" },
    validators: { onSubmit: validators[locale] },
    onSubmit,
    onSubmitInvalid: focusFirstError,
  });

  if (done) {
    return <FieldDescription role="status">{m.resetSent}</FieldDescription>;
  }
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
        {error ? <FieldError>{error}</FieldError> : null}
        <SubmitButton>{m.sendResetLink}</SubmitButton>
      </FieldGroup>
    </form>
  );
}
