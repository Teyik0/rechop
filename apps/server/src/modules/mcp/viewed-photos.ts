import { storedImagePattern } from "@rechop/server/lib/images";
import { fetchPublicFile } from "@rechop/server/lib/remote-file";
import type { ChatMiddleware, ModelMessage } from "@tanstack/ai";
import { toolDefinition } from "@tanstack/ai";
import { Value } from "typebox/value";

import { t } from "../shared";
import { MAX_VIEWED_PHOTOS, VIEW_PHOTOS } from "./constants";

const DOWNLOAD_MS = 10_000;

const addresses = () =>
  t.ObjectClosed({
    urls: t.Array(
      t.String({ pattern: storedImagePattern(), maxLength: 2048 }),
      {
        minItems: 1,
        maxItems: MAX_VIEWED_PHOTOS,
        uniqueItems: true,
        description:
          "Copied from the answer of another tool: urlLarge of a product or category image, url of a gallery photo.",
      },
    ),
  });

export const viewPhotos = () =>
  toolDefinition({
    name: VIEW_PHOTOS,
    description: `Look at photos already online, up to ${MAX_VIEWED_PHOTOS} at once: those of a product (get_product), of a category (get_category) or of the gallery of a store (get_store). You then see each one after its address. Call it before writing the caption of a photo, a description from it, or saying what it shows. It reads nothing else: not a photo attached to the conversation, which you see already, nor an address the user typed.`,
    inputSchema: addresses(),
  }).server((input) => input);

const viewedIn = (messages: ModelMessage[]) => {
  const calls = new Set(
    messages.flatMap(({ toolCalls = [] }) =>
      toolCalls.flatMap(({ id, function: { name } }) =>
        name === VIEW_PHOTOS ? [id] : [],
      ),
    ),
  );
  const asked = addresses();
  return ({ content, role, toolCallId }: ModelMessage) => {
    if (!(role === "tool" && toolCallId && calls.has(toolCallId))) {
      return [];
    }
    try {
      const result: unknown = JSON.parse(String(content));
      return Value.Check(asked, result) ? result.urls : [];
    } catch {
      return [];
    }
  };
};

const download = async (url: string) => {
  try {
    const file = await fetchPublicFile(url, AbortSignal.timeout(DOWNLOAD_MS));
    return Buffer.from(await file.arrayBuffer()).toString("base64");
  } catch (error) {
    console.error("A photo to view could not be downloaded", error);
    return null;
  }
};

const text = (content: string) => ({ type: "text" as const, content });

const shown = (url: string, value: string | null | undefined) =>
  value
    ? [
        text(`Photo online at ${url}`),
        {
          type: "image" as const,
          source: { type: "data" as const, value, mimeType: "image/webp" },
        },
      ]
    : [
        text(
          value === null
            ? `The photo at ${url} could not be read.`
            : `The photo at ${url} is not shown here any more: call ${VIEW_PHOTOS} to see it again.`,
        ),
      ];

const lastViewed = (viewed: string[][]) => {
  const last = new Map<string, number>();
  for (const [index, urls] of [...viewed.entries()].toReversed()) {
    for (const url of urls) {
      if (last.size < MAX_VIEWED_PHOTOS && !last.has(url)) {
        last.set(url, index);
      }
    }
  }
  return last;
};

const endOfResults = (messages: ModelMessage[], from: number) => {
  const next = messages.findIndex(
    ({ role }, index) => index > from && role !== "tool",
  );
  return next === -1 ? messages.length - 1 : next - 1;
};

export const viewedPhotos = (): ChatMiddleware => {
  const downloads = new Map<string, Promise<string | null>>();
  const read = async (url: string) => {
    const started = downloads.get(url) ?? download(url);
    downloads.set(url, started);
    return [url, await started] as const;
  };
  return {
    name: "viewed-photos",
    onConfig: async (_, { messages, providerMessages = messages }) => {
      const viewed = providerMessages.map(viewedIn(providerMessages));
      const last = lastViewed(viewed);
      if (last.size === 0) {
        return;
      }
      const photos = new Map(await Promise.all([...last.keys()].map(read)));
      const following = Map.groupBy(
        viewed.flatMap((urls, index) =>
          urls.map((url) => ({
            after: endOfResults(providerMessages, index),
            content: shown(
              url,
              last.get(url) === index ? photos.get(url) : undefined,
            ),
          })),
        ),
        ({ after }) => after,
      );
      return {
        providerMessages: providerMessages.flatMap((message, index) => {
          const content = following
            .get(index)
            ?.flatMap((photo) => photo.content);
          return content
            ? [message, { role: "user" as const, content }]
            : [message];
        }),
      };
    },
  };
};
