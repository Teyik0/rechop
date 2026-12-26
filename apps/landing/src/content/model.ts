export type Title = readonly [string, string];

export interface Feature {
  text: string;
  title: string;
}

export interface Plan {
  features: readonly string[];
  name: string;
  period: string;
  price: string;
}

export interface StockMode {
  id: "custom" | "packaging" | "shared" | "untracked" | "variant";
  name: string;
  text: string;
}

export interface Content {
  assistant: {
    answer: string;
    approve: string;
    approved: string;
    approvedText: string;
    change: string;
    details: readonly (readonly [string, string])[];
    question: string;
    reset: string;
    text: string;
    title: Title;
  };
  extras: { features: readonly Feature[]; title: Title };
  film: { captions: string; play: string; text: string; title: Title };
  final: { text: string; title: Title };
  footer: { contact: string; language: string; tagline: string };
  hero: {
    done: string;
    network: string;
    steps: readonly [string, string, string];
    text: string;
    title: Title;
    watch: string;
  };
  meta: { description: string; title: string };
  nav: {
    film: string;
    label: string;
    pricing: string;
    product: string;
    signIn: string;
    signUp: string;
    skip: string;
    stock: string;
    stores: string;
  };
  packs: {
    basil: string;
    fewer: string;
    more: string;
    ready: string;
    text: string;
    title: Title;
    zaatar: string;
  };
  pricing: {
    note: string;
    plans: readonly Plan[];
    site: {
      agent: Feature & { link: string };
      install: Feature & { link: string; subject: string };
      title: string;
    };
    title: Title;
  };
  product: {
    languages: string;
    text: string;
    title: Title;
    variants: readonly (readonly [string, number])[];
  };
  rush: {
    figures: readonly (readonly [string, string])[];
    note: string;
    replay: string;
    text: string;
  };
  stock: {
    crates: { jars: string; pouches: string };
    modes: readonly StockMode[];
    text: string;
    title: Title;
  };
  stores: { features: readonly Feature[]; text: string; title: Title };
}
