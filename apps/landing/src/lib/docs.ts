import accounts from "../../../../packages/sdk/docs/accounts.md" with { type: "text" };
import agents from "../../../../packages/sdk/docs/agents.md" with { type: "text" };
import backOffice from "../../../../packages/sdk/docs/back-office.md" with { type: "text" };
import cart from "../../../../packages/sdk/docs/cart.md" with { type: "text" };
import catalog from "../../../../packages/sdk/docs/catalog.md" with { type: "text" };
import checkout from "../../../../packages/sdk/docs/checkout.md" with { type: "text" };
import errors from "../../../../packages/sdk/docs/errors.md" with { type: "text" };
import react from "../../../../packages/sdk/docs/react.md" with { type: "text" };
import start from "../../../../packages/sdk/docs/start.md" with { type: "text" };
import type { DocSlug } from "./doc-pages";
import { DOC_PAGES, docPath, isDocSlug, SDK_VERSION } from "./doc-pages";
import { SITE_URL } from "./site";

const SOURCES: Record<DocSlug, string> = {
  start,
  catalog,
  cart,
  checkout,
  react,
  accounts,
  "back-office": backOffice,
  errors,
  agents,
};

const MARKER_LINE = /^<!-- .* -->\n/gmu;
const PAGE_LINK = /href="(?<slug>[\w-]+)\.md(?<hash>#[\w-]*)?"/gu;
const HTML_COMMENT = /<!--[\s\S]*?-->\n?/gu;
const CODE_BLOCK =
  /<pre><code class="language-(?<language>\w+)">(?<code>[\s\S]*?)<\/code><\/pre>/gu;
const ENTITIES: Record<string, string> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
};
const ENTITY = /&(?:amp|lt|gt|quot|#39);/gu;
const UNSAFE = /[&<>"]/gu;
const SCRIPT_TOKEN =
  /(?<comment>\/\/[^\n]*|\/\*[\s\S]*?\*\/)|(?<text>"(?:\\.|[^"\\\n])*"|`(?:\\.|[^`\\])*`)|\b(?<keyword>import|from|export|const|let|await|async|if|else|return|for|of|new|type|interface|function|throw|declare|typeof|as|true|false|null|undefined)\b|\b(?<number>\d[\d_]*)\b/gu;
const MARKUP_TOKEN =
  /(?<comment><!--[\s\S]*?-->)|(?<text>"[^"\n]*")|(?<keyword><\/?[\w-]+|\/?>)/gu;
const SHELL_TOKEN = /(?<comment>#[^\n]*)/gu;
const TOKENS: Record<string, RegExp> = {
  ts: SCRIPT_TOKEN,
  tsx: SCRIPT_TOKEN,
  json: SCRIPT_TOKEN,
  html: MARKUP_TOKEN,
  sh: SHELL_TOKEN,
};

export const markdownOf = (slug: DocSlug) =>
  SOURCES[slug].replace(MARKER_LINE, "");

const escapeHtml = (text: string) =>
  text.replace(
    UNSAFE,
    (unsafe) =>
      `&${{ "&": "amp", "<": "lt", ">": "gt", '"': "quot" }[unsafe]};`,
  );

const highlight = (code: string, language: string) => {
  const tokens = TOKENS[language];
  if (!tokens) {
    return escapeHtml(code);
  }
  let shown = "";
  let last = 0;
  for (const found of code.matchAll(tokens)) {
    const kind = Object.entries(found.groups ?? {}).find(
      ([, value]) => value !== undefined,
    )?.[0];
    shown += `${escapeHtml(code.slice(last, found.index))}<span class="tok-${kind}">${escapeHtml(found[0])}</span>`;
    last = found.index + found[0].length;
  }
  return shown + escapeHtml(code.slice(last));
};

export const htmlOf = (slug: DocSlug) =>
  Bun.markdown
    .html(SOURCES[slug], { headings: { ids: true } })
    .replace(HTML_COMMENT, "")
    .replace(PAGE_LINK, (link, linked: string, hash = "") =>
      isDocSlug(linked) ? `href="${docPath(linked)}${hash}"` : link,
    )
    .replace(CODE_BLOCK, (_, language: string, code: string) => {
      const plain = code.replace(
        ENTITY,
        (entity) => ENTITIES[entity] ?? entity,
      );
      return `<div class="doc-code"><pre><code class="language-${language}">${highlight(plain, language)}</code></pre></div>`;
    })
    .replaceAll("<table>", '<div class="doc-table"><table>')
    .replaceAll("</table>", "</table></div>");

const markdownUrl = (slug: DocSlug) => `${SITE_URL}/docs/${slug}.md`;

export const MARKDOWN_ROUTES = DOC_PAGES.map(({ slug }) => ({
  path: `/docs/${slug}.md`,
  text: () => markdownOf(slug),
}));

const RULES = `Rules for an agent building a shop with @rechop/sdk:

- Show the terms of legal() beside an unticked box; the checkout sends the termsId of the terms shown.
- Link every page to a withdrawal page, and pass it as pages.withdrawal.
- Show every refusal with messageOf(error, locale) or refusal.message; never retry an order by yourself.
- Show the prices of the quote; never compute one in the site.
- Before paying, show quote.blockedBy, the lines that are perishable (no withdrawal), and no VAT when taxScheme is FRANCHISE.
- Read the catalog where pages render; send the quote, the checkout and the sign-in from the browser.
- On the thanks page, call settle() then cart.close(order).
- No secret in a page: the store id is public, @rechop/sdk/admin runs on a server only.
- Never write the merchant's legal identity, terms, privacy policy or Stripe account: get_launch_status on https://dashboard.rechop.app/mcp says who does each step.
- Rechop takes payments in Stripe's test mode for now: pay test orders with 4242 4242 4242 4242.`;

export const llmsTxt = () =>
  [
    "# Rechop SDK",
    "",
    `> @rechop/sdk ${SDK_VERSION} sells a Rechop store from any website: catalog, a cart kept in the browser, prices and delivery from the server, and the order up to Stripe's payment page. MIT, on npm.`,
    "",
    RULES,
    "",
    "## Docs",
    "",
    ...DOC_PAGES.map(
      ({ slug, title, description }) =>
        `- [${title}](${markdownUrl(slug)}): ${description}`,
    ),
    "",
    "## Optional",
    "",
    `- [Every page in one file](${SITE_URL}/llms-full.txt)`,
    "- [The example shop to copy, and its guide for agents](https://github.com/Teyik0/rechop/blob/main/apps/storefront/AGENTS.md)",
    "",
  ].join("\n");

export const llmsFullTxt = () =>
  [
    `# Rechop SDK ${SDK_VERSION}`,
    "",
    RULES,
    "",
    ...DOC_PAGES.map(
      ({ slug }) => `<!-- ${markdownUrl(slug)} -->\n\n${markdownOf(slug)}`,
    ),
  ].join("\n");
