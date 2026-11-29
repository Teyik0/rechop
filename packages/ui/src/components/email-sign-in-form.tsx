import { useState } from "react";
import type { Static } from "typebox";
import { Type } from "typebox";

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

const emailBody = Type.Object({
  email: Type.String({
    format: "email",
    error: "Enter a valid email address.",
  }),
  method: Type.Union([Type.Literal("code"), Type.Literal("link")]),
});
const codeBody = Type.Object({
  code: Type.String({
    pattern: "^[0-9]{6}$",
    error: "Enter the 6-digit code from the email.",
  }),
});

interface EmailSignInFormProps {
  defaultEmail?: string;
  send: (values: Static<typeof emailBody>) => Promise<string | undefined>;
  verify: (values: {
    email: string;
    code: string;
  }) => Promise<string | undefined>;
}

export function EmailSignInForm({
  defaultEmail = "",
  send,
  verify,
}: EmailSignInFormProps) {
  const [sent, setSent] = useState<Static<typeof emailBody>>();
  const [{ error }, onSend] = useActionResult(
    async (values: Static<typeof emailBody>) => {
      const failure = await send(values);
      if (!failure) {
        setSent(values);
      }
      return failure;
    },
  );
  const form = useAppForm({
    defaultValues: { email: defaultEmail, method: "code" } as Static<
      typeof emailBody
    >,
    validators: { onSubmit: standardSchema(emailBody) },
    onSubmit: onSend,
    onSubmitInvalid: focusFirstError,
  });

  if (sent?.method === "link") {
    return (
      <FieldGroup>
        <FieldDescription role="status">
          We sent a sign-in link to <strong>{sent.email}</strong>. It expires in
          5 minutes.
        </FieldDescription>
        <Button onClick={() => setSent(undefined)} variant="outline">
          Use Another Email
        </Button>
      </FieldGroup>
    );
  }
  if (sent) {
    return (
      <CodeStep
        email={sent.email}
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
              label="Email"
              placeholder="you@example.com"
              spellCheck={false}
              type="email"
            />
          )}
        </form.AppField>
        {error ? <FieldError>{error}</FieldError> : null}
        <div className="grid gap-2">
          <SubmitButton onClick={() => form.setFieldValue("method", "code")}>
            Email Me a Code
          </SubmitButton>
          <SubmitButton
            onClick={() => form.setFieldValue("method", "link")}
            variant="outline"
          >
            Email Me a Sign-In Link
          </SubmitButton>
        </div>
      </FieldGroup>
    </form>
  );
}

function CodeStep({
  email,
  onBack,
  verify,
}: {
  email: string;
  onBack: () => void;
  verify: EmailSignInFormProps["verify"];
}) {
  const [{ error }, onSubmit] = useActionResult(
    async ({ code }: Static<typeof codeBody>) => await verify({ email, code }),
  );
  const form = useAppForm({
    defaultValues: { code: "" },
    validators: { onSubmit: standardSchema(codeBody) },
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
              description={`Sent to ${email}. It expires in 5 minutes.`}
              inputMode="numeric"
              label="Code"
              maxLength={6}
              placeholder="000000"
            />
          )}
        </form.AppField>
        {error ? <FieldError>{error}</FieldError> : null}
        <SubmitButton>Sign In</SubmitButton>
        <Button onClick={onBack} type="button" variant="ghost">
          Use Another Email
        </Button>
      </FieldGroup>
    </form>
  );
}
