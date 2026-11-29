import { useState } from "react";
import type { Static } from "typebox";
import { Type } from "typebox";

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

const totpBody = Type.Object({
  code: Type.String({
    pattern: "^[0-9]{6}$",
    error: "Enter the 6-digit code from your authenticator app.",
  }),
  trustDevice: Type.Boolean(),
});
const backupBody = Type.Object({
  code: Type.String({ minLength: 1, error: "Enter one of your backup codes." }),
  trustDevice: Type.Boolean(),
});
type TwoFactorValues = Static<typeof totpBody>;
type Verify = (values: TwoFactorValues) => Promise<string | undefined>;

interface TwoFactorFormProps {
  verifyBackupCode: Verify;
  verifyTotp: Verify;
}

export function TwoFactorForm({
  verifyBackupCode,
  verifyTotp,
}: TwoFactorFormProps) {
  const [backup, setBackup] = useState(false);
  return (
    <CodeForm
      backup={backup}
      key={String(backup)}
      onToggle={() => setBackup(!backup)}
      verify={backup ? verifyBackupCode : verifyTotp}
    />
  );
}

function CodeForm({
  backup,
  onToggle,
  verify,
}: {
  backup: boolean;
  onToggle: () => void;
  verify: Verify;
}) {
  const [{ error }, onSubmit] = useActionResult(verify);
  const form = useAppForm({
    defaultValues: { code: "", trustDevice: false },
    validators: { onSubmit: standardSchema(backup ? backupBody : totpBody) },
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
                label="Backup Code"
                spellCheck={false}
              />
            ) : (
              <field.TextField
                autoComplete="one-time-code"
                autoFocus
                className="text-center font-mono text-lg tracking-[0.5em]"
                inputMode="numeric"
                label="Authentication Code"
                maxLength={6}
                placeholder="000000"
              />
            )
          }
        </form.AppField>
        <form.AppField name="trustDevice">
          {(field) => (
            <field.CheckboxField label="Trust this device for 30 days" />
          )}
        </form.AppField>
        {error ? <FieldError>{error}</FieldError> : null}
        <SubmitButton>Verify</SubmitButton>
        <Button onClick={onToggle} type="button" variant="ghost">
          {backup ? "Use Your Authenticator App" : "Use a Backup Code"}
        </Button>
      </FieldGroup>
    </form>
  );
}
