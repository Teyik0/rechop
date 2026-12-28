import { focusFirstError, submitOnce } from "@rechop/ui/components/form";
import { standardSchema } from "@rechop/ui/lib/schema";
import { defineRoute } from "@teyik0/furin";
import { t } from "elysia";
import { useMemo, useState } from "react";

import { AuthPanel } from "../../../components/auth-panel";
import {
  CodeForm,
  emailField,
  nameField,
  passwordField,
  Refusal,
} from "../../../components/code-form";
import { SubmitButton, useAppForm } from "../../../components/form";
import {
  GoogleEntry,
  GoogleLink,
  useEntered,
  useGoogleLink,
} from "../../../components/google-entry";
import { useShopper } from "../../../components/shopper";
import { accountError } from "../../../lib/sign-in";
import { m } from "../../../paraglide/messages";
import { getLocale } from "../../../paraglide/runtime";

export const route = defineRoute("/(auth)/sign-up/")
  .config({ mode: "isr", revalidate: 3600 })
  .head(() => ({
    meta: [
      { title: m.auth_sign_up_meta_title() },
      { name: "description", content: m.auth_sign_up_meta_description() },
    ],
  }))
  .page(() => <SignUp />);

const WEAK = "PASSWORD_COMPROMISED";
const EMPTY = { name: "", email: "", password: "" };

interface Typed {
  email: string;
  name: string;
  password: string;
}

function SignUp() {
  const { rechop } = useShopper();
  const linking = useGoogleLink();
  const [skipped, setSkipped] = useState<unknown>();
  const [typed, setTyped] = useState<Typed>();
  const [refused, setRefused] = useState<string>();
  const [asked, setAsked] = useState(false);
  useEntered();
  const send = async (email: string) => {
    const { error } = await rechop.account.sendCode(
      email,
      "password",
      getLocale(),
    );
    return error ? accountError(error) : undefined;
  };
  if (linking && skipped !== linking) {
    return (
      <AuthPanel>
        <GoogleLink email={linking.email} onBack={() => setSkipped(linking)} />
      </AuthPanel>
    );
  }
  if (typed && asked) {
    return (
      <AuthPanel>
        <header>
          <h2>{m.auth_sign_up_code_title()}</h2>
          <p>{m.auth_sign_up_code_text()}</p>
        </header>
        <CodeForm
          email={typed.email}
          onBack={() => setAsked(false)}
          resend={() => send(typed.email)}
          submit={m.auth_sign_up_submit()}
          verify={async ({ code }) => {
            const { error } = await rechop.account.signUp({ ...typed, code });
            if (error && "code" in error && error.code === WEAK) {
              setTyped({ ...typed, password: "" });
              setRefused(accountError(error));
              setAsked(false);
              return;
            }
            return error ? accountError(error) : undefined;
          }}
        />
      </AuthPanel>
    );
  }
  return (
    <AuthPanel tab="/sign-up">
      <GoogleEntry />
      <DetailsForm
        refused={refused}
        send={async (details) => {
          const failure = await send(details.email);
          if (!failure) {
            setTyped(details);
            setRefused(undefined);
            setAsked(true);
          }
          return failure;
        }}
        typed={typed}
      />
    </AuthPanel>
  );
}

function DetailsForm({
  refused,
  send,
  typed = EMPTY,
}: {
  refused: string | undefined;
  send: (typed: Typed) => Promise<string | undefined>;
  typed: Typed | undefined;
}) {
  const locale = getLocale();
  const schema = useMemo(
    () =>
      standardSchema(
        t.Object({
          name: nameField(locale),
          email: emailField(locale),
          password: passwordField(locale),
        }),
      ),
    [locale],
  );
  const [error, setError] = useState(refused);
  const form = useAppForm({
    defaultValues: typed,
    validators: { onSubmit: schema },
    onSubmitInvalid: focusFirstError,
    onSubmit: async ({ value }) =>
      setError(await send({ ...value, name: value.name.trim() })),
  });
  return (
    <form {...submitOnce(form)} className="grid gap-5" noValidate>
      <form.AppField name="name">
        {(field) => (
          <field.TextField autoComplete="name" label={m.auth_name_label()} />
        )}
      </form.AppField>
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
      <form.AppField name="password">
        {(field) => (
          <field.TextField
            autoComplete="new-password"
            hint={m.auth_password_hint()}
            label={m.auth_password_label()}
            type="password"
          />
        )}
      </form.AppField>
      <Refusal>{error}</Refusal>
      <SubmitButton>{m.auth_sign_up_continue()}</SubmitButton>
    </form>
  );
}
