import { defineRoute } from "@teyik0/furin";
import { Link } from "@teyik0/furin/link";
import { useState } from "react";

import { authLink, AuthPanel } from "../../../components/auth-panel";
import { CodeForm } from "../../../components/code-form";
import { EmailForm } from "../../../components/email-form";
import { useEntered } from "../../../components/google-entry";
import { useShopper } from "../../../components/shopper";
import { accountError, useReturnSearch } from "../../../lib/sign-in";
import { m } from "../../../paraglide/messages";
import { getLocale } from "../../../paraglide/runtime";

export const route = defineRoute("/(auth)/forgot-password/")
  .config({ mode: "isr", revalidate: 3600 })
  .head(() => ({
    meta: [
      { title: m.auth_forgot_meta_title() },
      { name: "description", content: m.auth_forgot_meta_description() },
    ],
  }))
  .page(() => <ForgotPassword />);

function ForgotPassword() {
  const returnSearch = useReturnSearch();
  const { rechop } = useShopper();
  const [email, setEmail] = useState<string>();
  useEntered();
  const send = async (to: string) => {
    const { error } = await rechop.account.sendCode(
      to,
      "password",
      getLocale(),
    );
    return error ? accountError(error) : undefined;
  };
  return (
    <AuthPanel>
      <header>
        <h2>{m.auth_forgot_title()}</h2>
        <p>{m.auth_forgot_text()}</p>
      </header>
      {email ? (
        <CodeForm
          email={email}
          newPassword
          onBack={() => setEmail(undefined)}
          resend={() => send(email)}
          submit={m.auth_forgot_submit()}
          verify={async ({ code, password }) => {
            const { error } = await rechop.account.resetPassword({
              email,
              code,
              password,
            });
            return error ? accountError(error) : undefined;
          }}
        />
      ) : (
        <EmailForm
          send={async (typed) => {
            const refused = await send(typed);
            if (!refused) {
              setEmail(typed);
            }
            return refused;
          }}
          submit={m.auth_email_send()}
        />
      )}
      <Link className={authLink} to={`/sign-in${returnSearch}`}>
        {m.auth_back_to_sign_in()}
      </Link>
    </AuthPanel>
  );
}
