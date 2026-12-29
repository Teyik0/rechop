import { defineRoute, useLocale } from "@teyik0/furin";
import { useState } from "react";

import { authLink, AuthPanel } from "../../../../components/auth-panel";
import { CodeForm } from "../../../../components/code-form";
import { EmailForm } from "../../../../components/email-form";
import { useEntered } from "../../../../components/google-entry";
import { useShopper } from "../../../../components/shopper";
import { accountError, useSearch } from "../../../../lib/sign-in";
import { m } from "../../../../paraglide/messages";
import { getLocale } from "../../../../paraglide/runtime";

export const route = defineRoute("/(auth)/sign-in/email/")
  .config({ mode: "isr", revalidate: 3600 })
  .head(() => ({
    meta: [
      { title: m.auth_email_meta_title() },
      { name: "description", content: m.auth_email_meta_description() },
    ],
  }))
  .page(() => <EmailSignIn />);

function EmailSignIn() {
  const locale = useLocale();
  const search = useSearch();
  const { rechop } = useShopper();
  const [email, setEmail] = useState<string>();
  useEntered();
  const send = async (to: string) => {
    const { error } = await rechop.account.sendCode(to, "signIn", getLocale());
    return error ? accountError(error) : undefined;
  };
  return (
    <AuthPanel>
      <header>
        <h2>{m.auth_email_title()}</h2>
        <p>{m.auth_email_text()}</p>
      </header>
      {email ? (
        <CodeForm
          email={email}
          onBack={() => setEmail(undefined)}
          resend={() => send(email)}
          submit={m.auth_sign_in_submit()}
          verify={async ({ code }) => {
            const { error } = await rechop.account.signIn({ email, code });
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
      <a className={authLink} href={`/${locale}/sign-in${search}`}>
        {m.auth_back_to_sign_in()}
      </a>
    </AuthPanel>
  );
}
