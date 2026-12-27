import { MAX_FILE_NAME_CHARS } from "@rechop/server/modules/mcp/constants";
import * as McpModel from "@rechop/server/modules/mcp/model";
import type { UIMessage } from "@tanstack/ai/client";
import { Value } from "typebox/value";

import { contentOf, dataUrl } from "./chat-photos";

const LAST_BASE64_QUAD = 4;

export interface ChatFile {
  key: string;
  name: string;
  size: number;
  src: string;
}

export const filesOf = ({ id, parts, role }: UIMessage): ChatFile[] =>
  role === "user"
    ? parts.flatMap((part, index) =>
        part.type === "document" &&
        part.source.type === "data" &&
        Value.Check(McpModel.file, part.metadata)
          ? [
              {
                ...part.metadata,
                key: `${id}-${index}`,
                src: `data:${part.source.mimeType};base64,${part.source.value}`,
              },
            ]
          : [],
      )
    : [];

export const filePart = ({ name, size, src }: ChatFile) => ({
  type: "document" as const,
  source: { type: "data" as const, ...contentOf(src) },
  metadata: { name, size },
});

export const textBytes = (files: ChatFile[]) =>
  files.reduce((sum, { src }) => {
    const { value } = contentOf(src);
    const padding = value.slice(-LAST_BASE64_QUAD).split("=").length - 1;
    return sum + (value.length / 4) * 3 - padding;
  }, 0);

const encodingOf = ([first, second]: Uint8Array) => {
  if (first === 0xff && second === 0xfe) {
    return "utf-16le";
  }
  return first === 0xfe && second === 0xff ? "utf-16be" : "utf-8";
};

export const decoded = (bytes: Uint8Array) => {
  try {
    return new TextDecoder(encodingOf(bytes), { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
};

export const textFile = async (
  { name, size }: File,
  text: string,
  type: "text/csv" | "text/plain",
): Promise<ChatFile> => ({
  key: crypto.randomUUID(),
  name: name.slice(-MAX_FILE_NAME_CHARS),
  size,
  src: await dataUrl(new Blob([text], { type })),
});
