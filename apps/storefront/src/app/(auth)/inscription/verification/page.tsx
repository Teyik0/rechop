import { Button } from "@spice-world/ui/components/button";
import { FieldDescription } from "@spice-world/ui/components/field";
import { defineRoute } from "@teyik0/furin";
import { t } from "elysia";
import { MailIcon } from "lucide-react";
import { useEffect, useState, useTransition } from "react";

import { authLink, AuthPanel } from "../../../../components/auth-panel";
import { authClient } from "../../../../lib/auth";
import { afterSignInURL, useSearch } from "../../../../lib/sign-in";
import { COOLDOWN } from "./constants";

export const route = defineRoute("/(auth)/inscription/verification/")
  .config({ mode: "ssr", query: t.Object({ email: t.Optional(t.String()) }) })
  .head(() => ({
    meta: [
      { title: "Vérifiez votre e-mail — Spice World" },
      {
        name: "description",
        content:
          "Vérifiez votre adresse e-mail pour activer votre compte Spice World.",
      },
      { name: "robots", content: "noindex" },
    ],
  }))
  .page(({ query: { email } }) => (
    <AuthPanel
      title={
        <>
          Presque <em>prêt.</em>
        </>
      }
    >
      <span
        aria-hidden="true"
        className="border-ink grid size-12 place-items-center border"
      >
        <MailIcon />
      </span>
      <header>
        <h2>Vérifiez votre boîte mail</h2>
        <p>
          Nous avons envoyé un lien de confirmation
          {email ? (
            <>
              {" "}
              à <strong>{email}</strong>
            </>
          ) : null}
          . Cliquez dessus pour activer votre compte&nbsp;: vous serez connecté
          automatiquement.
        </p>
      </header>
      {email ? <Resend email={email} /> : null}
      <p className="text-mute text-center text-xs">
        Rien reçu&nbsp;? Regardez dans vos courriers indésirables.
      </p>
      <OtherAddress />
    </AuthPanel>
  ));

function OtherAddress() {
  const search = useSearch();
  return (
    <a className={authLink} href={`/inscription${search}`}>
      Utiliser une autre adresse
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
            setStatus("E-mail renvoyé.");
            setWait(COOLDOWN);
          })
        }
        variant="outline"
      >
        {wait > 0
          ? `Renvoyer l’e-mail · ${Math.floor(wait / 60)}:${String(wait % 60).padStart(2, "0")}`
          : "Renvoyer l’e-mail"}
      </Button>
      <FieldDescription className="not-empty:mt-3" role="status">
        {status}
      </FieldDescription>
    </div>
  );
}
