import type { ChatMiddleware, ModelMessage, UIMessage } from "@tanstack/ai";

import { imageLink } from "../shared";
import {
  ANY_TEXT,
  MAX_CHAT_PHOTOS,
  MAX_MESSAGE_PHOTOS,
  MAX_PHOTO_BYTES,
  PHOTO_REF,
  PHOTO_TYPES,
} from "./constants";
import { ChatPhotosRefused } from "./errors";
import type { RouteTool } from "./tools";
import { keepingOmissions, validatedByRoute, wholePattern } from "./tools";

type Message = ModelMessage | UIMessage;

const BASE64_CHARS = Math.ceil(MAX_PHOTO_BYTES / 3) * 4;

export const MAX_PHOTOS_CHARS = MAX_CHAT_PHOTOS * BASE64_CHARS;

type Part = Exclude<ModelMessage["content"], string | null>[number];

const partsOf = (message: Message): Part[] =>
  message.role === "user" &&
  "content" in message &&
  Array.isArray(message.content)
    ? message.content
    : [];

const isImage = (part: Part) => part.type === "image";

const fileOf = ({ source }: Extract<Part, { type: "image" }>) => {
  const type = PHOTO_TYPES.find((known) => known === source?.mimeType);
  if (
    !(type && source.type === "data" && typeof source.value === "string") ||
    source.value.length > BASE64_CHARS
  ) {
    return;
  }
  const bytes = Buffer.from(source.value, "base64");
  return bytes.length > 0 && bytes.toString("base64") === source.value
    ? new File([bytes], `photo.${type.slice("image/".length)}`, { type })
    : undefined;
};

export function photosOf(messages: Message[]) {
  const sent = messages.map((message) => partsOf(message).filter(isImage));
  const images = sent.flat();
  const files = images.flatMap((image) => fileOf(image) ?? []);
  return images.length > MAX_CHAT_PHOTOS ||
    files.length < images.length ||
    sent.some(({ length }) => length > MAX_MESSAGE_PHOTOS)
    ? new ChatPhotosRefused()
    : files;
}

export const base64Size = (files: File[]) =>
  files.reduce((sum, { size }) => sum + Math.ceil(size / 3) * 4, 0);

const labelled = (messages: ModelMessage[]) => {
  let number = 0;
  return messages.map((message) => {
    const parts = partsOf(message);
    return parts.some(isImage)
      ? {
          ...message,
          content: parts.flatMap((part): Part[] => {
            if (!isImage(part)) {
              return [part];
            }
            number += 1;
            return [{ type: "text", content: `photo:${number}` }, part];
          }),
        }
      : message;
  });
};

export const photoLabels: ChatMiddleware = {
  name: "photo-labels",
  onConfig: (_, { messages }) => ({ providerMessages: labelled(messages) }),
};

const { format, pattern = "" } = imageLink as {
  format?: string;
  pattern?: string;
};
const linkPattern = wholePattern(pattern);

const labelling = (schema: unknown, count: number): unknown => {
  if (Array.isArray(schema)) {
    return schema.map((item) => labelling(item, count));
  }
  if (typeof schema !== "object" || schema === null) {
    return schema;
  }
  const node = schema as Record<string, unknown>;
  return format && node.format === format && node.pattern === linkPattern
    ? {
        type: node.type,
        maxLength: node.maxLength,
        pattern: `^(?:https://${ANY_TEXT}|photo:[1-${count}])$`,
        description: `The label of a photo attached in this conversation (${Array.from({ length: count }, (_, index) => `photo:${index + 1}`).join(", ")}), or: ${node.description}`,
      }
    : Object.fromEntries(
        Object.entries(node).map(([key, child]) => [
          key,
          labelling(child, count),
        ]),
      );
};

export const takingPhotos = (
  { description, inputSchema }: Pick<RouteTool, "description" | "inputSchema">,
  { length }: File[],
) => {
  const schema = keepingOmissions(
    inputSchema["~standard"].jsonSchema.input({ target: "draft-2020-12" }),
  );
  const withRefs = length > 0 ? labelling(schema, length) : schema;
  return {
    description: Bun.deepEquals(withRefs, schema)
      ? description
      : `${description} An attached photo needs no public address: send it here, url being its label, such as url: "photo:1".`,
    inputSchema: validatedByRoute(withRefs as Record<string, unknown>),
  };
};

const photoAt = (url: unknown, photos: File[]) => {
  if (!(typeof url === "string" && PHOTO_REF.test(url))) {
    return;
  }
  const photo = photos[Number(url.slice("photo:".length)) - 1];
  if (!photo) {
    throw new Error(
      `There is no ${url}: this conversation holds ${photos.length} photos.`,
    );
  }
  return photo;
};

export function withPhotos(value: unknown, photos: File[]): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => withPhotos(item, photos));
  }
  if (typeof value !== "object" || value === null) {
    return value;
  }
  const { url, ...rest } = value as { url?: unknown };
  const file = photoAt(url, photos);
  return {
    ...Object.fromEntries(
      Object.entries(file ? rest : value).map(([key, child]) => [
        key,
        withPhotos(child, photos),
      ]),
    ),
    ...(file && { file }),
  };
}
