import type { Content } from "./model";

export const en: Content = {
  meta: {
    title: "Rechop: all your online stores, one back office",
    description:
      "Create a product once and sell it in all your stores. Rechop brings catalog, stock, prices, discounts and orders together, without overselling.",
  },
  nav: {
    label: "Main navigation",
    skip: "Skip to content",
    film: "The film",
    product: "Products",
    stock: "Stock",
    stores: "Stores",
    pricing: "Pricing",
    signIn: "Sign in",
    signUp: "Open my store",
  },
  hero: {
    title: ["One store today.", "Five tomorrow."],
    text: "Rechop brings your products, stock, prices and orders together. Create a product once, sell it in all your online stores.",
    watch: "Watch the film",
    network: "Connected stores that share their stock",
    steps: ["Open a fourth store", "Open the fifth", "Add a warehouse"],
    done: "Your turn: open yours",
  },
  film: {
    title: ["All of Rechop", "in 78 seconds."],
    text: "One product, five stores, a warehouse, and 200 customers paying at the same moment.",
    play: "Play the film, with sound",
    captions: "English",
  },
  product: {
    title: ["Create it", "just once."],
    text: "Name, photos, variants, prices: a single product, with its text in each language. Fix it in one place and every store follows.",
    languages: "Label language",
    variants: [
      ["50 g, pouch", 6.9],
      ["50 g, jar", 8.9],
      ["100 g, pouch", 11.9],
      ["100 g, jar", 14.9],
    ],
  },
  packs: {
    title: ["Build", "packs."],
    text: "A pack draws on the stock of its products. Rechop works out how many you can assemble.",
    basil: "Basil per box",
    zaatar: "Zaatar per box",
    fewer: "Remove one basil",
    more: "Add one basil",
    ready: "boxes can be assembled now",
  },
  stock: {
    title: ["Stock,", "your way."],
    text: "Five ways to count, chosen product by product.",
    crates: { pouches: "Pouches", jars: "Jars" },
    modes: [
      {
        id: "variant",
        name: "Per variant",
        text: "Each variant has its own stock.",
      },
      {
        id: "packaging",
        name: "Per packaging",
        text: "Pouches on one side, jars on the other, whatever the weight.",
      },
      {
        id: "shared",
        name: "Shared",
        text: "Every variant draws on the same stock.",
      },
      {
        id: "custom",
        name: "Custom",
        text: "A variant can also draw on another product’s stock.",
      },
      {
        id: "untracked",
        name: "Not tracked",
        text: "Nothing to count: the product is always available.",
      },
    ],
  },
  stores: {
    title: ["Every store,", "its own rules."],
    text: "The catalog is shared. The rest is decided store by store.",
    features: [
      {
        title: "Its own prices",
        text: "A trade price here, a retail price there, for the same product.",
      },
      {
        title: "Its own offers",
        text: "A code or an automatic discount, in one store or in all of them.",
      },
      {
        title: "Its own catalog",
        text: "The full range here, a selection there.",
      },
    ],
  },
  rush: {
    figures: [
      ["200", "carts"],
      ["50", "units"],
      ["0", "oversold"],
    ],
    text: "Four stores sell the same stock at the same moment. 50 orders go through, the other 150 are refused before payment.",
    replay: "Run the rush again",
    note: "Local load test, December 2026: 200 simultaneous orders handled in 1.3 s, with a simulated payment.",
  },
  assistant: {
    title: ["Ask.", "Approve."],
    text: "The assistant reads your orders and stock, then prepares the change. Nothing moves until you agree.",
    question: "Move 20 zaatar from Principal to Lyon",
    answer: "Here is the transfer. I will record it once you approve.",
    change: "1 change to approve",
    details: [
      ["Quantity", "20"],
      ["From", "Principal"],
      ["To", "Lyon"],
    ],
    approve: "Approve",
    approved: "Approved",
    approvedText: "Principal goes from 138 to 118, Lyon from 80 to 100.",
    reset: "Start again",
  },
  extras: {
    title: ["And everything else", "it takes to sell."],
    features: [
      {
        title: "Orders and parcels",
        text: "From payment to shipping, parcel by parcel.",
      },
      {
        title: "Stock locations",
        text: "Warehouses and stores, with transfers between them.",
      },
      {
        title: "Collections",
        text: "Group your products and bring them forward.",
      },
      { title: "Customers", text: "Everyone’s details and orders." },
      { title: "Shipping", text: "Your rates and free shipping thresholds." },
      { title: "Domains", text: "Each store at its own address." },
      { title: "Team", text: "Invite your colleagues, each with a role." },
      { title: "AI apps", text: "Connect Claude to your back office." },
    ],
  },
  pricing: {
    title: ["Simple prices,", "no commitment."],
    plans: [
      {
        name: "Free",
        price: "€0",
        period: "per month",
        features: ["2% per sale", "1 store", "100 products"],
      },
      {
        name: "Pro",
        price: "€19",
        period: "per month",
        features: ["0.5% per sale", "1 store", "Unlimited products"],
      },
      {
        name: "Max",
        price: "€39",
        period: "per month",
        features: ["0% per sale", "Up to 50 stores", "Unlimited products"],
      },
    ],
    note: "Prices exclude tax. Stripe also takes its own fee on each payment.",
    site: {
      title: "What about your storefront?",
      agent: {
        title: "Built with your AI agent",
        text: "It starts from our template, connected to your catalog, and fits it to your brand.",
        link: "See the template",
      },
      install: {
        title: "Set up by us",
        text: "The site, the catalog and payments, ready to sell. From €490, paid once.",
        link: "Tell us about your project",
        subject: "My store project",
      },
    },
  },
  final: {
    title: ["Your whole commerce,", "on one platform."],
    text: "An account, a store name, and you can create your first product.",
  },
  footer: {
    contact: "Email us",
    tagline: "The back office of all your stores.",
    language: "Language",
  },
};
