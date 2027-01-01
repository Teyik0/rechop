import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { Route as AdminRoute } from "../src/admin";
import { MESSAGES as ADMIN_MESSAGES } from "../src/admin-messages";
import type { Route } from "../src/client";
import { MESSAGES } from "../src/messages";
import { DOC_PAGES } from "./pages";

const SDK = join(import.meta.dir, "..");
const SNIPPETS = join(SDK, "consumer/docs");
const SNIPPET =
  /^<!-- snippet: (?<file>[\w./-]+?)(?:#(?<region>[\w-]+))? -->$/u;
const CODES = /^<!-- codes: (?<set>store|admin) -->$/u;
const CODES_END = "<!-- /codes -->";
const FENCE = "```";
const COMPILED = new Set(["ts", "tsx", "js", "jsx", "html"]);
const REGION = /^\s*\/\/ #(?:end)?region\b/u;
const ROUTE_START = /^ {2}(?<name>\w+): \{$/u;
const ROUTE_END = /^ {2}\};$/u;
const UNREACHED = new Set([
  "NETWORK_ERROR",
  "TOO_MANY_REQUESTS",
  "UNEXPECTED_ANSWER",
  "SITE_SIGN_IN_UNAVAILABLE",
]);

const STORE_METHODS: Record<Route, readonly string[]> = {
  account: [],
  accountCode: ["account.sendCode"],
  accountDeletion: ["account.delete"],
  accountExport: ["account.export"],
  accountGoogle: ["account.signInWithGoogle"],
  accountGoogleUnlinked: ["account.unlinkGoogle"],
  accountOrders: ["account.orders"],
  accountSession: ["account.signIn", "account.signUp", "account.resetPassword"],
  accountSessionClosed: ["account.revokeSession"],
  accountSessions: ["account.sessions"],
  accountUpdate: ["account.update"],
  addressRead: ["account.addresses.read"],
  addressSuggestions: ["account.addresses.suggest"],
  categories: ["categories.list"],
  categoriesCount: ["categories.count"],
  category: ["categories.get"],
  checkout: ["checkout"],
  gallery: ["gallery"],
  legal: ["legal"],
  locations: ["locations"],
  picks: ["products.picks"],
  product: ["products.get"],
  productBySlug: ["products.bySlug"],
  products: ["products.list"],
  productsCount: ["products.count"],
  profile: ["store"],
  quote: ["quote"],
  settle: ["settle"],
  withdraw: ["withdraw"],
};

const ADMIN_METHODS: Record<AdminRoute, readonly string[]> = {
  assembly: ["inventories.assembly"],
  categories: ["categories.list"],
  categoriesCount: ["categories.count"],
  category: ["categories.get"],
  categoryCreate: ["categories.create"],
  categoryDelete: ["categories.delete"],
  categoryUpdate: ["categories.update"],
  collection: ["collections.get"],
  collections: ["collections.list"],
  components: ["products.components"],
  inventories: ["inventories.list"],
  inventoriesFacets: ["inventories.facets"],
  inventory: ["inventories.get"],
  inventoryLevels: ["inventories.levels"],
  inventoryProducts: ["inventories.products"],
  locales: ["locales.list"],
  location: ["locations.get"],
  locations: ["locations.list"],
  locationUpdate: ["locations.update"],
  picks: ["products.picks"],
  product: ["products.get"],
  productBySlug: ["products.bySlug"],
  productCreate: ["products.create"],
  productDelete: ["products.delete"],
  products: ["products.list"],
  productsCount: ["products.count"],
  productsFacets: ["products.facets"],
  productsUpdate: ["products.updateMany"],
  productUpdate: ["products.update"],
  store: ["stores.get"],
  stores: ["stores.list"],
  storeUpdate: ["stores.update"],
};

const routeBlocks = (source: string) => {
  const blocks = new Map<string, string>();
  let name: string | undefined;
  let lines: string[] = [];
  for (const line of source.split("\n")) {
    const started = ROUTE_START.exec(line)?.groups?.name;
    if (started) {
      name = started;
      lines = [];
    } else if (name && ROUTE_END.test(line)) {
      blocks.set(name, lines.join("\n"));
      name = undefined;
    } else if (name) {
      lines.push(line);
    }
  }
  return blocks;
};

const quoted = (names: Iterable<string>) =>
  [...new Set(names)].map((name) => `\`${name}\``).join(", ");

const GOOGLE_RETURN =
  "`account.get().googleError`, after the return from Google";
const STORE_CODES: Readonly<Record<string, string>> = {
  EMAIL_CODE_REQUIRED: GOOGLE_RETURN,
  GOOGLE_EMAIL_UNVERIFIED: GOOGLE_RETURN,
  GOOGLE_SIGN_IN_CANCELLED: GOOGLE_RETURN,
  GOOGLE_UNAVAILABLE: `\`account.signInWithGoogle\`, ${GOOGLE_RETURN}`,
  PASSWORD_COMPROMISED: "`account.signUp`, `account.resetPassword`",
  SIGN_IN_EXPIRED: GOOGLE_RETURN,
};

const SIGN_IN_CODES: Readonly<Record<string, readonly string[]>> = {
  SIGN_IN_CANCELLED: ["signIn.finish"],
  SIGN_IN_ENDED: ["signIn.refresh"],
  SIGN_IN_EXPIRED: ["signIn.finish"],
};

const LOCAL_CODES = /export type LocalCode =(?<codes>[^;]+);/u;

const cell = (text: string) => text.replaceAll("|", "\\|");

const read = (path: string) => readFileSync(path, "utf8");

const codeTable = (set: "store" | "admin") => {
  const store = set === "store";
  const contract = read(
    join(SDK, store ? "src/contract.gen.ts" : "src/admin.gen.ts"),
  );
  const blocks = routeBlocks(contract);
  const methods: Record<string, readonly string[]> = store
    ? STORE_METHODS
    : ADMIN_METHODS;
  const signIn = read(join(SDK, "src/sign-in.ts"));
  const local = read(join(SDK, "src/messages.ts"));
  const localCodes = LOCAL_CODES.exec(local)?.groups?.codes;
  const answeredBy = (code: string) => {
    const routes = [...blocks].filter(([, block]) =>
      block.includes(`"${code}"`),
    );
    const named = store ? STORE_CODES[code] : undefined;
    if (named) {
      return named;
    }
    if (UNREACHED.has(code) || routes.length === blocks.size) {
      return "any call";
    }
    const callers = routes.flatMap(([route]) => methods[route] ?? []);
    if (callers.length) {
      return quoted(callers);
    }
    if (store && localCodes?.includes(`"${code}"`)) {
      return "the checkout, before it sends";
    }
    if (store) {
      return "the SDK";
    }
    if (signIn.includes(`"${code}"`)) {
      return quoted(SIGN_IN_CODES[code] ?? ["signIn.finish", "signIn.refresh"]);
    }
    return "`details.problems` of `PATCH_REJECTED`";
  };
  const sentences: Readonly<Record<string, string>> = store
    ? MESSAGES.en
    : ADMIN_MESSAGES.en;
  return [
    "| Code | Sentence | Answered by |",
    "| ---- | -------- | ----------- |",
    ...Object.keys(sentences)
      .sort()
      .map(
        (code) =>
          `| \`${code}\` | ${cell(sentences[code] ?? "")} | ${answeredBy(code)} |`,
      ),
  ];
};

const snippetOf = (file: string, region: string | undefined) => {
  const source = read(join(SNIPPETS, file));
  const lines = source.trimEnd().split("\n");
  if (!region) {
    return lines.filter((line) => !REGION.test(line));
  }
  const start = lines.findIndex(
    (line) => line.trim() === `// #region ${region}`,
  );
  const end = lines.findIndex(
    (line, index) => index > start && line.trim() === "// #endregion",
  );
  if (start < 0 || end < 0) {
    throw new Error(`${file} has no region ${region}`);
  }
  const body = lines.slice(start + 1, end);
  const indent = Math.min(
    ...body
      .filter((line) => line.trim())
      .map((line) => line.length - line.trimStart().length),
  );
  return body.map((line) => line.slice(indent));
};

const closingOf = (lines: string[], from: number, path: string) => {
  const closing = lines.findIndex(
    (line, index) => index > from && line === FENCE,
  );
  if (closing < 0) {
    throw new Error(`${path}:${from + 1}: a code block is never closed`);
  }
  return closing;
};

export const render = (path: string, text: string) => {
  const lines = text.split("\n");
  const written: string[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    const snippet = SNIPPET.exec(line)?.groups;
    const codes = CODES.exec(line)?.groups;
    if (snippet?.file) {
      const start = lines.findIndex((next, at) => at > index && next !== "");
      const fence = lines[start] ?? "";
      if (!fence.startsWith(FENCE)) {
        throw new Error(`${path}:${index + 1}: a snippet needs a code block`);
      }
      const closing = closingOf(lines, start, path);
      written.push(
        line,
        "",
        fence,
        ...snippetOf(snippet.file, snippet.region),
        FENCE,
      );
      index = closing;
    } else if (codes?.set === "store" || codes?.set === "admin") {
      const end = lines.indexOf(CODES_END, index);
      if (end < 0) {
        throw new Error(`${path}:${index + 1}: ${CODES_END} is missing`);
      }
      written.push(line, "", ...codeTable(codes.set), "", CODES_END);
      index = end;
    } else if (line.startsWith(FENCE)) {
      const language = line.slice(FENCE.length).trim();
      if (COMPILED.has(language)) {
        throw new Error(
          `${path}:${index + 1}: a ${language} block must come from a compiled file: put <!-- snippet: file#region --> before it`,
        );
      }
      const closing = closingOf(lines, index, path);
      written.push(...lines.slice(index, closing + 1));
      index = closing;
    } else {
      written.push(line);
    }
  }
  return written.join("\n");
};

export const DOC_FILES = [
  ...DOC_PAGES.map(({ slug }) => join(import.meta.dir, `${slug}.md`)),
  join(SDK, "README.md"),
];

export const staleDocs = () =>
  DOC_FILES.flatMap((path) => {
    const text = read(path);
    const next = render(path, text);
    return next === text ? [] : [{ path, text: next }];
  });

if (import.meta.main) {
  const stale = staleDocs();
  if (Bun.argv.includes("--check")) {
    for (const { path } of stale) {
      console.error(
        `${path} does not show the code it names: run 'bun run --cwd packages/sdk docs'`,
      );
    }
    process.exit(stale.length ? 1 : 0);
  }
  await Promise.all(stale.map(({ path, text }) => Bun.write(path, text)));
  console.info(`${stale.length} file(s) written`);
}
