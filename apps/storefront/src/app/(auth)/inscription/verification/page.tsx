import { Button } from "@spice-world/ui/components/button";
import { FieldDescription } from "@spice-world/ui/components/field";
import { defineRoute } from "@teyik0/furin";
import { Link } from "@teyik0/furin/link";
import { t } from "elysia";
import { MailIcon } from "lucide-react";
import { useEffect, useState, useTransition } from "react";

import { authLink, AuthPanel } from "../../../../components/auth-panel";
import { authClient } from "../../../../lib/api";
import { authError } from "../../../../lib/sign-in";

const COOLDOWN = 60;

export const route = defineRoute("/(auth)/inscription/verification/")
  .config({
    mode: "isr",
    revalidate: 3600,
    query: t.Object({ email: t.Optional(t.String()) }),
  })
  .head(() => ({
    meta: [
      { title: "Vérifiez votre e-mail — Spice World" },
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
      <Link className={authLink} to="/inscription">
        Utiliser une autre adresse
      </Link>
    </AuthPanel>
  ));

function Resend({ email }: { email: string }) {
  const [wait, setWait] = useState(COOLDOWN);
  const [status, setStatus] = useState("");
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
              callbackURL: `${window.location.origin}/compte`,
            });
            if (error) {
              setStatus(authError(error));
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
