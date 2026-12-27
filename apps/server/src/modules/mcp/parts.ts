import type { ModelMessage, UIMessage } from "@tanstack/ai";

export type Part = Exclude<ModelMessage["content"], string | null>[number];

export const partsOf = (message: ModelMessage | UIMessage): Part[] =>
  message.role === "user" &&
  "content" in message &&
  Array.isArray(message.content)
    ? message.content
    : [];

export const base64Length = (bytes: number) => Math.ceil(bytes / 3) * 4;
