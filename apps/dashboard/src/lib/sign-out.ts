import { authClient } from "./api";
import { forgetChat } from "./chat-storage";

export const signOut = async () => {
  const { data: session } = await authClient.getSession();
  const { error } = await authClient.signOut();
  if (session && !error) {
    await forgetChat(session.user.id);
  }
  return error;
};
