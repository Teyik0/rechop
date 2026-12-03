import { authClient } from "./api";

export const RETRY = "Une erreur est survenue. Réessayez.";

export const signInWithGoogle = async () => {
  const { error } = await authClient.signIn.social({
    provider: "google",
    callbackURL: `${window.location.origin}/compte`,
    errorCallbackURL: `${window.location.origin}/connexion`,
  });
  return error ? (error.message ?? RETRY) : undefined;
};
