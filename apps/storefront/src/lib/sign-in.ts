import { authClient } from "./api";

export const authError = ({
  code,
  message,
}: {
  code?: string;
  message?: string;
}) =>
  code === "TWO_FACTOR_REQUIRED"
    ? "Ce compte est protégé par la double authentification. Connectez-vous avec votre mot de passe."
    : (message ?? "Une erreur est survenue. Réessayez.");

export const signInWithGoogle = async () => {
  const { error } = await authClient.signIn.social({
    provider: "google",
    callbackURL: `${window.location.origin}/compte`,
    errorCallbackURL: `${window.location.origin}/connexion`,
  });
  return error ? authError(error) : undefined;
};
