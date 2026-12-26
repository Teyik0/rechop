import { indexedDBPersistence } from "@tanstack/ai-react";

const WRITE_EVERY_MS = 300;

const device = indexedDBPersistence({ keyPrefix: "chat:" });
const waiting = new Map<string, Parameters<typeof device.setItem>[1]>();
let timer: ReturnType<typeof setTimeout> | undefined;

const writeNow = async () => {
  clearTimeout(timer);
  timer = undefined;
  const conversations = [...waiting];
  waiting.clear();
  try {
    await Promise.all(
      conversations.map(([id, conversation]) =>
        device.setItem(id, conversation),
      ),
    );
  } catch (error) {
    console.warn("The conversation could not be stored on this device", error);
  }
};

export const chatStorage: typeof device = {
  getItem: (id) => waiting.get(id) ?? device.getItem(id),
  setItem: (id, conversation) => {
    waiting.set(id, conversation);
    timer ??= setTimeout(writeNow, WRITE_EVERY_MS);
  },
  removeItem: async (id) => {
    waiting.delete(id);
    try {
      await device.removeItem(id);
    } catch (error) {
      console.warn("The conversation could not be removed", error);
    }
  },
};

export const keepChatStored = (userId: string) => {
  localStorage.removeItem(`chat:${userId}`);
  const onHide = () => {
    if (document.visibilityState === "hidden") {
      writeNow();
    }
  };
  document.addEventListener("visibilitychange", onHide);
  return () => document.removeEventListener("visibilitychange", onHide);
};
