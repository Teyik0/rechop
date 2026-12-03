import type { Static } from "typebox";
import { Type } from "typebox";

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

const resetPasswordBody = (m: AuthMessages) =>
  Type.Object({
    newPassword: Type.String({ minLength: 8, error: m.passwordTooShort }),
    confirmPassword: Type.String(),
  });
const validators = byLocale((m) => standardSchema(resetPasswordBody(m)));

interface ResetPasswordFormProps {
  action: (
    values: Static<ReturnType<typeof resetPasswordBody>>,
  ) => Promise<string | undefined>;
  locale?: Locale;
}

export function ResetPasswordForm({
  action,
  locale = "en",
}: ResetPasswordFormProps) {
  const m = authMessages[locale];
  const [{ done, error }, onSubmit] = useActionResult(action);
  const form = useAppForm({
    defaultValues: { newPassword: "", confirmPassword: "" },
    validators: { onSubmit: validators[locale] },
    onSubmit,
    onSubmitInvalid: focusFirstError,
  });

  if (done) {
    return <FieldDescription role="status">{m.resetDone}</FieldDescription>;
  }
  return (
    <form action={submitOnce(form)} noValidate>
      <FieldGroup>
        <form.AppField name="newPassword">
          {(field) => (
            <field.TextField
              autoComplete="new-password"
              label={m.newPassword}
              type="password"
            />
          )}
        </form.AppField>
        <form.AppField
          name="confirmPassword"
          validators={{
            onSubmit: ({ value, fieldApi }) =>
              value === fieldApi.form.getFieldValue("newPassword")
                ? undefined
                : { message: m.passwordsMismatch },
          }}
        >
          {(field) => (
            <field.TextField
              autoComplete="new-password"
              label={m.confirmPassword}
              type="password"
            />
          )}
        </form.AppField>
        {error ? <FieldError>{error}</FieldError> : null}
        <SubmitButton>{m.resetPassword}</SubmitButton>
      </FieldGroup>
    </form>
  );
}
