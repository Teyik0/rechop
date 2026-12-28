import { focusFirstError, submitOnce } from "@rechop/ui/components/form";
import { standardSchema } from "@rechop/ui/lib/schema";
import { defineRoute, useLocale } from "@teyik0/furin";
import { Link } from "@teyik0/furin/link";
import { t } from "elysia";
import { useMemo, useState } from "react";

import { authLink, AuthPanel } from "../../../components/auth-panel";
import {
  emailField,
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
import { accountError, useReturnSearch, useSearch } from "../../../lib/sign-in";
import { m } from "../../../paraglide/messages";
import { getLocale } from "../../../paraglide/runtime";

export const route = defineRoute("/(auth)/sign-in/")
  .config({ mode: "isr", revalidate: 3600 })
  .head(() => ({
    meta: [
      { title: m.auth_sign_in_meta_title() },
      { name: "description", content: m.auth_sign_in_meta_description() },
    ],
  }))
  .page(() => <SignIn />);

function SignIn() {
  const locale = useLocale();
  const search = useSearch();
  const returnSearch = useReturnSearch();
  const linking = useGoogleLink();
  const [skipped, setSkipped] = useState<unknown>();
  useEntered();
  if (linking && skipped !== linking) {
    return (
      <AuthPanel>
        <GoogleLink email={linking.email} onBack={() => setSkipped(linking)} />
      </AuthPanel>
    );
  }
  return (
    <AuthPanel tab="/sign-in">
      <GoogleEntry />
      <PasswordForm
        forgot={
          <Link
            className={`${authLink} text-[13px]`}
            to={`/forgot-password${returnSearch}`}
          >
            {m.auth_sign_in_forgot()}
          </Link>
        }
      />
      <a className={authLink} href={`/${locale}/sign-in/email${search}`}>
        {m.auth_sign_in_email_code()}
      </a>
    </AuthPanel>
  );
}

function PasswordForm({ forgot }: { forgot: React.ReactNode }) {
  const { rechop } = useShopper();
  const locale = getLocale();
  const schema = useMemo(
    () =>
      standardSchema(
        t.Object({
          email: emailField(locale),
          password: passwordField(locale),
        }),
      ),
    [locale],
  );
  const [error, setError] = useState<string>();
  const form = useAppForm({
    defaultValues: { email: "", password: "" },
    validators: { onSubmit: schema },
    onSubmitInvalid: focusFirstError,
    onSubmit: async ({ value }) => {
      const { error: refused } = await rechop.account.signIn(value);
      setError(refused ? accountError(refused) : undefined);
    },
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
      <form.AppField name="password">
        {(field) => (
          <field.TextField
            autoComplete="current-password"
            hint={forgot}
            label={m.auth_password_label()}
            type="password"
          />
        )}
      </form.AppField>
      <Refusal>{error}</Refusal>
      <SubmitButton>{m.auth_sign_in_submit()}</SubmitButton>
    </form>
  );
}
