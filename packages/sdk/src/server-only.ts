export const refuseBrowser = (name: string): void => {
  if (typeof window !== "undefined" && typeof document !== "undefined") {
    throw new Error(
      `${name} runs on your server only: in a browser, the client secret and the member's tokens would be readable by anyone. Call it from a server route.`,
    );
  }
};
