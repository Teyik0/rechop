import { authClient } from "./api";

export const requireAdmin = async () => {
  const { data } = await authClient.getSession({
    query: { disableCookieCache: true },
  });
  if (data?.user.role === "admin") {
    return;
  }
  await authClient.signOut();
  return "This account has no access to the back office.";
};
