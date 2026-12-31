import { defineRoute } from "@teyik0/furin";

import { DocsShell } from "../../components/docs-shell";
import { docHead } from "../../lib/doc-head";
import { DOC_PAGES } from "../../lib/doc-pages";
import { htmlOf, markdownOf } from "../../lib/docs";

export const route = defineRoute("/docs/")
  .config({ mode: "ssg" })
  .loader(() => ({ html: htmlOf("start"), markdown: markdownOf("start") }))
  .head(() => docHead(START))
  .page(({ html, markdown }) => (
    <DocsShell html={html} markdown={markdown} slug="start" />
  ));

const [START] = DOC_PAGES;
