import { focusFirstError, submitOnce } from "@rechop/ui/components/form";
import { standardSchema } from "@rechop/ui/lib/schema";
import { t } from "elysia";
import { useMemo, useState } from "react";

import { m } from "../paraglide/messages";
import { getLocale } from "../paraglide/runtime";
import { emailField, Refusal } from "./code-form";
import { SubmitButton, useAppForm } from "./form";

export function EmailForm({
  send,
  submit,
}: {
  send: (email: string) => Promise<string | undefined>;
  submit: string;
}) {
  const locale = getLocale();
  const schema = useMemo(
    () => standardSchema(t.Object({ email: emailField(locale) })),
    [locale],
  );
  const [error, setError] = useState<string>();
  const form = useAppForm({
    defaultValues: { email: "" },
    validators: { onSubmit: schema },
    onSubmitInvalid: focusFirstError,
    onSubmit: async ({ value }) => setError(await send(value.email)),
  });
  return (
    <form {...submitOnce(form)} className="grid gap-5" noValidate>
      <form.AppField name="email">
        {(field) => (
          <field.TextField
            autoComplete="email"
            label={m.auth_email_label()}
            spellCheck={false}
            type="email"
          />
        )}
      </form.AppField>
      <Refusal>{error}</Refusal>
      <SubmitButton>{submit}</SubmitButton>
    </form>
  );
}
