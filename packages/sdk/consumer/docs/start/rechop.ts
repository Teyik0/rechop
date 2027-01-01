import { createRechop } from "@rechop/sdk";

// A language your store serves: store() lists them in locales.
export const locale = "en";
export const rechop = createRechop({ storeId: "your-store-id" });

export const element = <Kind extends HTMLElement>(id: string) =>
  document.querySelector(`#${id}`) as Kind;
