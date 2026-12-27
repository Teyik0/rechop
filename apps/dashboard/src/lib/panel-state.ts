export const panelOpen = (
  cookie: "chat_state" | "sidebar_state",
  loaded: boolean,
) => {
  if (typeof document === "undefined") {
    return loaded;
  }
  const saved = new URLSearchParams(document.cookie.replaceAll("; ", "&")).get(
    cookie,
  );
  return saved ? saved === "true" : loaded;
};
