import { MAX_CHAT_BYTES } from "@rechop/server/modules/mcp/constants";
import type { UIMessage } from "@tanstack/ai/client";
import { uiMessagesToWire } from "@tanstack/ai/client";

import type { ChatFile } from "./chat-files";
import { filePart, filesOf } from "./chat-files";
import type { ChatPhoto } from "./chat-photos";
import { imagePart, photosOf } from "./chat-photos";

const CROWDED_FROM = 0.8;

export interface Draft {
  files: ChatFile[];
  photos: ChatPhoto[];
  text: string;
}

export const EMPTY_DRAFT: Draft = { files: [], photos: [], text: "" };

export const isEmpty = ({ files, photos, text }: Draft) =>
  !text.trim() && files.length === 0 && photos.length === 0;

export const textOf = ({ parts }: UIMessage) =>
  parts
    .flatMap((part) => (part.type === "text" ? [part.content] : []))
    .join("\n\n");

export const draftOf = (message: UIMessage): Draft => ({
  files: filesOf(message),
  photos: photosOf(message),
  text: textOf(message),
});

export const messageOf = ({ files, photos, text }: Draft) => {
  const content = text.trim();
  return files.length + photos.length > 0
    ? {
        content: [
          ...(content ? [{ type: "text" as const, content }] : []),
          ...files.map(filePart),
          ...photos.map(imagePart),
        ],
      }
    : content;
};

export const weightOf = (messages: readonly UIMessage[]) => {
  const texts = messages.map((message) => ({
    ...message,
    parts: message.parts.filter(
      ({ type }) => type !== "document" && type !== "image",
    ),
  }));
  return new Blob([JSON.stringify(uiMessagesToWire(texts))]).size;
};

export const isCrowded = (messages: readonly UIMessage[]) =>
  weightOf(messages) > MAX_CHAT_BYTES * CROWDED_FROM;

export const answerEndingAt = (
  messages: readonly UIMessage[],
  position: number,
) => {
  const next = messages[position + 1];
  if (next && next.role !== "user") {
    return null;
  }
  const asked = messages.findLastIndex(
    ({ role }, index) => index < position && role === "user",
  );
  return messages
    .slice(asked + 1, position + 1)
    .map(textOf)
    .filter(Boolean)
    .join("\n\n");
};

const appliedIn = ({ parts }: UIMessage) =>
  parts.some(
    (part) => part.type === "tool-call" && part.approval?.approved === true,
  );

const askedAt = (messages: readonly UIMessage[]) =>
  messages.findLastIndex(({ role }) => role === "user");

const hasApplied = (messages: readonly UIMessage[]) =>
  messages.slice(askedAt(messages) + 1).some(appliedIn);

export const hasAnswer = (messages: readonly UIMessage[]) =>
  messages
    .slice(askedAt(messages) + 1)
    .some(
      (message) =>
        Boolean(textOf(message).trim()) ||
        message.parts.some(({ type }) => type === "tool-call"),
    );

export const redoable = (messages: readonly UIMessage[]) =>
  hasApplied(messages) ? undefined : messages[askedAt(messages)]?.id;
