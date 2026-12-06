import { ResetPasswordForm } from "@spice-world/ui/components/reset-password-form";
import { defineRoute } from "@teyik0/furin";
import { Link } from "@teyik0/furin/link";
import { t } from "elysia";

import { authLink, AuthPanel } from "../../../components/auth-panel";
import { authClient } from "../../../lib/auth";

export const route = defineRoute("/(auth)/reinitialiser-mot-de-passe/")
  .config({ mode: "ssr", query: t.Object({ token: t.Optional(t.String()) }) })
  .head(() => ({
    meta: [
      { title: "Nouveau mot de passe — Spice World" },
      {
        name: "description",
        content:
          "Choisissez un nouveau mot de passe pour votre compte Spice World.",
      },
      { name: "robots", content: "noindex" },
    ],
  }))
  .page(({ query: { token } }) => (
    <AuthPanel>
      {token ? (
        <>
          <header>
            <h2>Nouveau mot de passe</h2>
            <p>Utilisez au moins 8 caractères.</p>
          </header>
          <ResetPasswordForm
            action={async ({ newPassword }) => {
              const { error } = await authClient.resetPassword({
                newPassword,
                token,
              });
              if (!error) {
                return;
              }
              return error.code === "INVALID_TOKEN"
                ? "Ce lien est invalide ou a expiré. Demandez-en un nouveau."
                : error.message;
            }}
            locale="fr"
          />
        </>
      ) : (
        <header>
          <h2>Lien invalide</h2>
          <p>
            Ce lien est incomplet ou a expiré.{" "}
            <Link className={authLink} to="/mot-de-passe-oublie">
              Demandez-en un nouveau
            </Link>
            .
          </p>
        </header>
      )}
      <Link className={authLink} to="/connexion">
        Retour à la connexion
      </Link>
    </AuthPanel>
  ));
