import { Button } from "@spice-world/ui/components/button";
import { FieldError } from "@spice-world/ui/components/field";
import { defineRoute } from "@teyik0/furin";
import { useNavigate } from "@teyik0/furin/link";
import { useState, useTransition } from "react";

import { AuthPanel } from "../../../components/auth-panel";
import { authClient } from "../../../lib/api";
import { RETRY } from "../../../lib/sign-in";

export const route = defineRoute("/(auth)/compte/")
  .config({ mode: "ssr" })
  .loader(async ({ headers, redirect }) => {
    const { data: session } = await authClient.getSession({
      query: { disableCookieCache: true },
      fetchOptions: { headers: { cookie: headers.cookie ?? "" } },
    });
    if (!session) {
      throw redirect("/connexion");
    }
    return { user: session.user };
  })
  .head(() => ({
    meta: [
      { title: "Mon compte — Spice World" },
      { name: "robots", content: "noindex" },
    ],
  }))
  .page(({ user }) => (
    <AuthPanel
      title={
        <>
          Bonjour, <em>{user.name}.</em>
        </>
      }
    >
      <header>
        <p className="mono dim">Connecté en tant que</p>
        <h2 translate="no">{user.email}</h2>
      </header>
      <SignOut />
    </AuthPanel>
  ));

function SignOut() {
  const navigate = useNavigate();
  const [error, setError] = useState<string>();
  const [pending, startTransition] = useTransition();
  return (
    <>
      <Button
        disabled={pending}
        onClick={() =>
          startTransition(async () => {
            const { error: failure } = await authClient.signOut();
            if (failure) {
              setError(failure.message ?? RETRY);
              return;
            }
            await navigate({ to: "/", replace: true });
          })
        }
        variant="outline"
      >
        {pending ? "Déconnexion…" : "Se déconnecter"}
      </Button>
      {error ? <FieldError>{error}</FieldError> : null}
    </>
  );
}
