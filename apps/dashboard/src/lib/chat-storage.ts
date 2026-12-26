import { indexedDBPersistence } from "@tanstack/ai-react";
import { useSyncExternalStore } from "react";

const WRITE_EVERY_MS = 1000;

const device = indexedDBPersistence({ keyPrefix: "chat:" });
const waiting = new Map<string, Parameters<typeof device.setItem>[1]>();
const forgotten = new Set<string>();
const watchers = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | undefined;
let writing = Promise.resolve();
let stored = true;

const setStored = (value: boolean) => {
  stored = value;
  for (const notify of watchers) {
    notify();
  }
};

const write = async (previous: Promise<void>) => {
  await previous;
  const conversations = [...waiting];
  waiting.clear();
  try {
    await Promise.all(
      conversations.map(([id, conversation]) =>
        device.setItem(id, conversation),
      ),
    );
    setStored(true);
  } catch (error) {
    console.warn("The conversation could not be stored on this device", error);
    setStored(false);
  }
};

const writeNow = () => {
  clearTimeout(timer);
  timer = undefined;
  writing = write(writing);
};

export const chatStorage: typeof device = {
  getItem: async (id) => {
    forgotten.delete(id);
    await writing;
    return waiting.get(id) ?? (await device.getItem(id));
  },
  setItem: (id, conversation) => {
    if (forgotten.has(id)) {
      return;
    }
    waiting.set(id, conversation);
    timer ??= setTimeout(writeNow, WRITE_EVERY_MS);
  },
  removeItem: async (id) => {
    waiting.delete(id);
    await writing;
    try {
      await device.removeItem(id);
    } catch (error) {
      console.warn("The conversation could not be removed", error);
    }
  },
};

export const forgetChat = async (userId: string) => {
  forgotten.add(userId);
  await chatStorage.removeItem(userId);
};

export const useChatStored = () =>
  useSyncExternalStore(
    (notify) => {
      watchers.add(notify);
      return () => {
        watchers.delete(notify);
      };
    },
    () => stored,
    () => true,
  );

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
