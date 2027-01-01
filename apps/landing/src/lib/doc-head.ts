import type { HeadOptions } from "@teyik0/furin/client";

import type { DocPage } from "./doc-pages";
import { docPath } from "./doc-pages";
import { SITE_URL } from "./site";

export const docHead = ({ description, slug, title }: DocPage): HeadOptions => {
  const url = `${SITE_URL}${docPath(slug)}`;
  const name = `${title} · Rechop SDK`;
  return {
    meta: [
      { title: name },
      { name: "description", content: description },
      { property: "og:type", content: "article" },
      { property: "og:site_name", content: "Rechop" },
      { property: "og:title", content: name },
      { property: "og:description", content: description },
      { property: "og:url", content: url },
    ],
    links: [
      { rel: "canonical", href: url },
      {
        rel: "alternate",
        type: "text/markdown",
        href: `${SITE_URL}/docs/${slug}.md`,
      },
    ],
  };
};
