import type { ModelMessage, UIMessage } from "@tanstack/ai";

export const questionsOf = (messages: (ModelMessage | UIMessage)[]) => {
  const hash = new Bun.CryptoHasher("sha256");
  for (const message of messages) {
    if (message.role === "user" && "content" in message) {
      hash.update(
        typeof message.content === "string"
          ? JSON.stringify([message.content])
          : JSON.stringify(
              (message.content ?? []).map((part) => {
                if (part.type === "text") {
                  return (
                    part.content ?? (part as unknown as { text: string }).text
                  );
                }
                return part.type === "image" || part.type === "document"
                  ? part.source.value
                  : part.type;
              }),
            ),
      );
    }
  }
  return hash.digest("hex");
};
