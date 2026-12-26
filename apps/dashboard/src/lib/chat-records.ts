import { isFields, parsedDeep } from "./chat-changes";
import type { Fields } from "./chat-changes";
import { languageName } from "./locales";

const WRITES = /^(?:add|assemble|create|transfer|update|verify)_/u;

export const stepName = (toolName: string) => {
  const name = toolName.replaceAll("_", " ");
  return name.charAt(0).toUpperCase() + name.slice(1);
};

const words = (value: unknown) => (typeof value === "string" ? value : "");

const textIn = (texts: unknown, locale: string) =>
  isFields(texts)
    ? words(texts[locale]) || words(Object.values(texts).find(Boolean))
    : words(texts);

export type Page =
  | { to: "/discounts/:id"; params: { id: string } }
  | { to: "/products/:slug"; params: { slug: string } }
  | { to: "/products"; search?: { categories: string[] } }
  | { to: "/settings" }
  | { to: "/settings/locations/:id"; params: { id: string } }
  | { to: "/settings/stores/:id"; params: { id: string } }
  | { to: "/stocks"; search: { usedBy: string } };

interface Written {
  name: string;
  page?: Page;
}

const productAt = (product: Fields, locale: string): Written => {
  const translations = isFields(product.translations)
    ? Object.values({
        first: product.translations[locale],
        ...product.translations,
      }).filter(isFields)
    : [];
  const [text] = translations;
  const slug = words(text?.slug);
  return {
    name: words(text?.name),
    page: slug ? { to: "/products/:slug", params: { slug } } : undefined,
  };
};

const PAGES: Record<string, (id: string) => Page | undefined> = {
  category: (id) => ({ to: "/products", search: { categories: [id] } }),
  collection: () => undefined,
  discount: (id) => ({ to: "/discounts/:id", params: { id } }),
  inventory: (id) => ({ to: "/stocks", search: { usedBy: id } }),
  location: (id) => ({ to: "/settings/locations/:id", params: { id } }),
  packs: (id) => ({ to: "/stocks", search: { usedBy: id } }),
  stock: (id) => ({ to: "/stocks", search: { usedBy: id } }),
  store: (id) => ({ to: "/settings/stores/:id", params: { id } }),
};

export const writtenBy = (
  toolName: string,
  output: unknown,
  locale: string,
): Written | undefined => {
  const record = parsedDeep(output);
  if (!(WRITES.test(toolName) && isFields(record))) {
    return;
  }
  if (toolName === "update_products") {
    const count = Array.isArray(record.products) ? record.products.length : 0;
    return {
      name: count === 1 ? "1 product" : `${count} products`,
      page: { to: "/products" },
    };
  }
  if (toolName.endsWith("_product")) {
    return productAt(record, locale);
  }
  const [, kind = ""] = toolName.split("_");
  if (kind === "language") {
    return {
      name: languageName(words(record.code)),
      page: { to: "/settings" },
    };
  }
  const id = words(record.id);
  return {
    name: textIn(record.name, locale),
    page: id ? PAGES[kind]?.(id) : undefined,
  };
};
