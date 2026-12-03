import { useState } from "react";
import type { Static } from "typebox";
import { Type } from "typebox";

import type { AuthMessages, Locale } from "../lib/auth-messages";
import { authMessages, byLocale } from "../lib/auth-messages";
import { standardSchema } from "../lib/schema";
import { Button } from "./button";
import { FieldDescription, FieldError, FieldGroup } from "./field";
import {
  focusFirstError,
  SubmitButton,
  submitOnce,
  useActionResult,
  useAppForm,
} from "./form";

const emailBody = (m: AuthMessages) =>
  Type.Object({
    email: Type.String({ format: "email", error: m.emailInvalid }),
    method: Type.Union([Type.Literal("code"), Type.Literal("link")]),
  });
const emailValidators = byLocale((m) => standardSchema(emailBody(m)));
const codeValidators = byLocale((m) =>
  standardSchema(
    Type.Object({
      code: Type.String({ pattern: "^[0-9]{6}$", error: m.codeInvalid }),
    }),
  ),
);
type EmailValues = Static<ReturnType<typeof emailBody>>;

interface EmailSignInFormProps {
  defaultEmail?: string;
  locale?: Locale;
  send: (values: EmailValues) => Promise<string | undefined>;
  verify: (values: {
    email: string;
    code: string;
  }) => Promise<string | undefined>;
}

export function EmailSignInForm({
  defaultEmail = "",
  locale = "en",
  send,
  verify,
}: EmailSignInFormProps) {
  const m = authMessages[locale];
  const [sent, setSent] = useState<EmailValues>();
  const [{ error }, onSend] = useActionResult(async (values: EmailValues) => {
    const failure = await send(values);
    if (!failure) {
      setSent(values);
    }
    return failure;
  });
  const form = useAppForm({
    defaultValues: { email: defaultEmail, method: "code" } as EmailValues,
    validators: { onSubmit: emailValidators[locale] },
    onSubmit: onSend,
    onSubmitInvalid: focusFirstError,
  });

  if (sent?.method === "link") {
    return (
      <FieldGroup>
        <FieldDescription role="status">
          {m.linkSentTo} <strong>{sent.email}</strong>. {m.linkExpires}
        </FieldDescription>
        <Button onClick={() => setSent(undefined)} variant="outline">
          {m.useAnotherEmail}
        </Button>
      </FieldGroup>
    );
  }
  if (sent) {
    return (
      <CodeStep
        email={sent.email}
        locale={locale}
        onBack={() => setSent(undefined)}
        verify={verify}
      />
    );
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
        <div className="grid gap-2">
          <SubmitButton onClick={() => form.setFieldValue("method", "code")}>
            {m.emailCode}
          </SubmitButton>
          <SubmitButton
            onClick={() => form.setFieldValue("method", "link")}
            variant="outline"
          >
            {m.emailLink}
          </SubmitButton>
        </div>
      </FieldGroup>
    </form>
  );
}

function CodeStep({
  email,
  locale,
  onBack,
  verify,
}: {
  email: string;
  locale: Locale;
  onBack: () => void;
  verify: EmailSignInFormProps["verify"];
}) {
  const m = authMessages[locale];
  const [{ error }, onSubmit] = useActionResult(
    async ({ code }: { code: string }) => await verify({ email, code }),
  );
  const form = useAppForm({
    defaultValues: { code: "" },
    validators: { onSubmit: codeValidators[locale] },
    onSubmit,
    onSubmitInvalid: focusFirstError,
  });
  return (
    <form action={submitOnce(form)} noValidate>
      <FieldGroup>
        <form.AppField name="code">
          {(field) => (
            <field.TextField
              autoComplete="one-time-code"
              autoFocus
              className="text-center font-mono text-lg tracking-[0.5em]"
              description={`${m.codeSentTo} ${email}. ${m.codeExpires}`}
              inputMode="numeric"
              label={m.code}
              maxLength={6}
              placeholder="000000"
            />
          )}
        </form.AppField>
        {error ? <FieldError>{error}</FieldError> : null}
        <SubmitButton>{m.signIn}</SubmitButton>
        <Button onClick={onBack} type="button" variant="ghost">
          {m.useAnotherEmail}
        </Button>
      </FieldGroup>
    </form>
  );
}
