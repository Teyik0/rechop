import { ParaglideMessage } from "@inlang/paraglide-js-react";
import { Button } from "@spice-world/ui/components/button";
import { FieldDescription } from "@spice-world/ui/components/field";
import { defineRoute, useLocale } from "@teyik0/furin";
import { t } from "elysia";
import { MailIcon } from "lucide-react";
import { useEffect, useState, useTransition } from "react";

import { authLink, AuthPanel } from "../../../../components/auth-panel";
import { authClient } from "../../../../lib/auth";
import { afterSignInURL, useSearch } from "../../../../lib/sign-in";
import { m } from "../../../../paraglide/messages";
import { COOLDOWN } from "./constants";

export const route = defineRoute("/(auth)/sign-up/verification/")
  .config({ mode: "ssr", query: t.Object({ email: t.Optional(t.String()) }) })
  .head(() => ({
    meta: [
      { title: m.auth_verify_meta_title() },
      { name: "description", content: m.auth_verify_meta_description() },
      { name: "robots", content: "noindex" },
    ],
  }))
  .page(({ query: { email } }) => (
    <AuthPanel
      title={
        <ParaglideMessage
          markup={{ em: ({ children }) => <em>{children}</em> }}
          message={m.auth_verify_panel_title}
        />
      }
    >
      <span
        aria-hidden="true"
        className="border-ink grid size-12 place-items-center border"
      >
        <MailIcon />
      </span>
      <header>
        <h2>{m.auth_verify_title()}</h2>
        <p>
          {email ? (
            <ParaglideMessage
              inputs={{ email }}
              markup={{ strong: ({ children }) => <strong>{children}</strong> }}
              message={m.auth_verify_sent_to}
            />
          ) : (
            m.auth_verify_sent()
          )}
        </p>
      </header>
      {email ? <Resend email={email} /> : null}
      <p className="text-mute text-center text-xs">{m.auth_verify_spam()}</p>
      <OtherAddress />
    </AuthPanel>
  ));

function OtherAddress() {
  const locale = useLocale();
  const search = useSearch();
  return (
    <a className={authLink} href={`/${locale}/sign-up${search}`}>
      {m.auth_verify_other_address()}
    </a>
  );
}

function Resend({ email }: { email: string }) {
  const [wait, setWait] = useState(COOLDOWN);
  const [status, setStatus] = useState<string>();
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    if (wait === 0) {
      return;
    }
    const timer = setTimeout(() => setWait((left) => left - 1), 1000);
    return () => clearTimeout(timer);
  }, [wait]);

  return (
    <div className="grid">
      <Button
        disabled={wait > 0 || pending}
        onClick={() =>
          startTransition(async () => {
            const { error } = await authClient.sendVerificationEmail({
              email,
              callbackURL: afterSignInURL(),
            });
            if (error) {
              setStatus(error.message);
              return;
            }
            setStatus(m.auth_verify_resent());
            setWait(COOLDOWN);
          })
        }
        variant="outline"
      >
        {wait > 0
          ? m.auth_verify_resend_wait({
              time: `${Math.floor(wait / 60)}:${String(wait % 60).padStart(2, "0")}`,
            })
          : m.auth_verify_resend()}
      </Button>
      <FieldDescription className="not-empty:mt-3" role="status">
        {status}
      </FieldDescription>
    </div>
  );
}
