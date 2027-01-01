export interface DocPage {
  description: string;
  group: "Guides" | "Reference";
  preview?: boolean;
  slug: string;
  title: string;
}

export const DOC_PAGES = [
  {
    slug: "start",
    title: "Start",
    group: "Guides",
    description:
      "From a Rechop account to a test order: a shop of three pages with @rechop/sdk, or the example site to copy.",
  },
  {
    slug: "catalog",
    title: "Catalog",
    group: "Guides",
    description:
      "The store, its products, packs, categories, places with their opening hours, photos and legal texts.",
  },
  {
    slug: "cart",
    title: "Cart and quote",
    group: "Guides",
    description:
      "The cart kept in the visitor's browser, and its prices, discounts and delivery asked to the server.",
  },
  {
    slug: "checkout",
    title: "Checkout",
    group: "Guides",
    description:
      "Delivery or pickup, the terms, every refusal the server can answer, Stripe, the thanks page and withdrawals.",
  },
  {
    slug: "react",
    title: "React",
    group: "Guides",
    description:
      "useCart, useQuote, useCheckout and useAccount, rendered on a server and hydrated in the browser.",
  },
  {
    slug: "accounts",
    title: "Customer accounts",
    group: "Guides",
    preview: true,
    description:
      "Customers who sign in at your store with a code, a password or Google: their orders, devices and data.",
  },
  {
    slug: "back-office",
    title: "Back-office",
    group: "Guides",
    preview: true,
    description:
      "@rechop/sdk/admin: your site's back-office changes products, prices, photos and opening hours as a member of the team.",
  },
  {
    slug: "errors",
    title: "Error codes",
    group: "Reference",
    description:
      "Every code an answer can carry, its sentence, and the calls that answer it.",
  },
  {
    slug: "agents",
    title: "For AI agents",
    group: "Reference",
    description:
      "What an agent building a shop must keep working, and where it reads these pages as Markdown.",
  },
] as const satisfies readonly DocPage[];

export type DocSlug = (typeof DOC_PAGES)[number]["slug"];
