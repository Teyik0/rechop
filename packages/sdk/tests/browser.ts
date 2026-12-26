class MemoryStorage {
  readonly #items = new Map<string, string>();

  getItem(key: string) {
    return this.#items.get(key) ?? null;
  }

  setItem(key: string, value: string) {
    this.#items.set(key, value);
  }

  removeItem(key: string) {
    this.#items.delete(key);
  }
}

export const openBrowser = () => {
  const window = Object.assign(new EventTarget(), {
    localStorage: new MemoryStorage(),
  });
  Object.assign(globalThis, { window, document: {} });
  return window;
};

export const closeBrowser = () => {
  Reflect.deleteProperty(globalThis, "window");
  Reflect.deleteProperty(globalThis, "document");
};
