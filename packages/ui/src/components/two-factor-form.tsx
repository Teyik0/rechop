import { useState } from "react";
import { Type } from "typebox";

import type { Locale } from "../lib/auth-messages";
import { authMessages, byLocale } from "../lib/auth-messages";
import { standardSchema } from "../lib/schema";
import { Button } from "./button";
import { FieldError, FieldGroup } from "./field";
import {
  focusFirstError,
  SubmitButton,
  submitOnce,
  useActionResult,
  useAppForm,
} from "./form";

const totpValidators = byLocale((m) =>
  standardSchema(
    Type.Object({
      code: Type.String({ pattern: "^[0-9]{6}$", error: m.totpInvalid }),
      trustDevice: Type.Boolean(),
    }),
  ),
);
const backupValidators = byLocale((m) =>
  standardSchema(
    Type.Object({
      code: Type.String({ minLength: 1, error: m.backupMissing }),
      trustDevice: Type.Boolean(),
    }),
  ),
);
type Verify = (values: {
  code: string;
  trustDevice: boolean;
}) => Promise<string | undefined>;

interface TwoFactorFormProps {
  locale?: Locale;
  verifyBackupCode: Verify;
  verifyTotp: Verify;
}

export function TwoFactorForm({
  locale = "en",
  verifyBackupCode,
  verifyTotp,
}: TwoFactorFormProps) {
  const [backup, setBackup] = useState(false);
  return (
    <CodeForm
      backup={backup}
      key={String(backup)}
      locale={locale}
      onToggle={() => setBackup(!backup)}
      verify={backup ? verifyBackupCode : verifyTotp}
    />
  );
}

function CodeForm({
  backup,
  locale,
  onToggle,
  verify,
}: {
  backup: boolean;
  locale: Locale;
  onToggle: () => void;
  verify: Verify;
}) {
  const m = authMessages[locale];
  const [{ error }, onSubmit] = useActionResult(verify);
  const form = useAppForm({
    defaultValues: { code: "", trustDevice: false },
    validators: {
      onSubmit: (backup ? backupValidators : totpValidators)[locale],
    },
    onSubmit,
    onSubmitInvalid: focusFirstError,
  });

  return (
    <form action={submitOnce(form)} noValidate>
      <FieldGroup>
        <form.AppField name="code">
          {(field) =>
            backup ? (
              <field.TextField
                autoComplete="off"
                autoFocus
                className="font-mono"
                label={m.backupCode}
                spellCheck={false}
              />
            ) : (
              <field.TextField
                autoComplete="one-time-code"
                autoFocus
                className="text-center font-mono text-lg tracking-[0.5em]"
                inputMode="numeric"
                label={m.authCode}
                maxLength={6}
                placeholder="000000"
              />
            )
          }
        </form.AppField>
        <form.AppField name="trustDevice">
          {(field) => <field.CheckboxField label={m.trustDevice} />}
        </form.AppField>
        {error ? <FieldError>{error}</FieldError> : null}
        <SubmitButton>{m.verify}</SubmitButton>
        <Button onClick={onToggle} type="button" variant="ghost">
          {backup ? m.useAuthenticator : m.useBackupCode}
        </Button>
      </FieldGroup>
    </form>
  );
}
