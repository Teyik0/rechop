import { MAX_CHAT_BYTES } from "@rechop/server/modules/mcp/constants";
import type { ModelMessage, UIMessage } from "@tanstack/ai/client";

import type { Fields } from "./chat-changes";
import { isFields, parsedDeep } from "./chat-changes";
import { weightOf } from "./chat-draft";

const LIGHTENED_FROM = 0.4;
const READ_AGAIN =
  "Left out to save room: this product was changed since. Read it again before you change it again.";

const areShown = (
  messages: ModelMessage[] | UIMessage[],
): messages is UIMessage[] => messages.every((message) => "parts" in message);

const productIn = (value: unknown) => {
  const product = parsedDeep(value);
  return isFields(product) && typeof product.id === "string"
    ? { ...product, id: product.id }
    : undefined;
};

export function withoutStaleReads(messages: ModelMessage[] | UIMessage[]) {
  if (
    !areShown(messages) ||
    weightOf(messages) < MAX_CHAT_BYTES * LIGHTENED_FROM
  ) {
    return messages;
  }
  const lighter = new Map<string, string>();
  const reads = new Map<string, string[]>();
  for (const part of messages.flatMap(({ parts }) => parts)) {
    if (part.type !== "tool-call") {
      continue;
    }
    if (part.name === "get_product") {
      const id = productIn(part.input)?.id ?? "";
      reads.set(id, [...(reads.get(id) ?? []), part.id]);
    }
    const changed =
      part.name === "update_product" ? productIn(part.output) : undefined;
    if (changed && "version" in changed) {
      const { id, translations, version }: Fields & { id: string } = changed;
      lighter.set(part.id, JSON.stringify({ id, translations, version }));
      for (const read of reads.get(id) ?? []) {
        lighter.set(read, READ_AGAIN);
      }
      reads.delete(id);
    }
  }
  return messages.map((message) => ({
    ...message,
    parts: message.parts.map((part) => {
      if (part.type === "tool-result") {
        const content = lighter.get(part.toolCallId);
        return content ? { ...part, content } : part;
      }
      const output = part.type === "tool-call" && lighter.get(part.id);
      return output ? { ...part, output } : part;
    }),
  }));
}
