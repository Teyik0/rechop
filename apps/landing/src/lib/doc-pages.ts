import type { DocSlug } from "../../../../packages/sdk/docs/pages";
import { DOC_PAGES } from "../../../../packages/sdk/docs/pages";
import { version } from "../../../../packages/sdk/package.json" with { type: "json" };

export type { DocSlug } from "../../../../packages/sdk/docs/pages";
export { DOC_PAGES } from "../../../../packages/sdk/docs/pages";
export type DocPage = (typeof DOC_PAGES)[number];

export const SDK_VERSION: string = version;

export const isDocSlug = (slug: string): slug is DocSlug =>
  DOC_PAGES.some((page) => page.slug === slug);

export const docPath = (slug: DocSlug) =>
  slug === "start" ? "/en/docs" : `/en/docs/${slug}`;
