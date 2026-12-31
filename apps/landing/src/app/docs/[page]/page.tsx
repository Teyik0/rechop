import { defineRoute, notFound } from "@teyik0/furin";
import { t } from "elysia";

import { DocsShell } from "../../../components/docs-shell";
import { docHead } from "../../../lib/doc-head";
import { DOC_PAGES, isDocSlug } from "../../../lib/doc-pages";
import { htmlOf, markdownOf } from "../../../lib/docs";

export const route = defineRoute("/docs/$page/")
  .config({
    mode: "ssg",
    dynamicParams: false,
    params: t.Object({ page: t.String({ minLength: 1 }) }),
  })
  .staticParams(({ params }) =>
    params.locale === "en"
      ? OTHER_PAGES.map(({ slug }) => ({ page: slug }))
      : [],
  )
  .loader(({ params }) => {
    const page = OTHER_PAGES.find(({ slug }) => slug === params.page);
    if (!(page && isDocSlug(page.slug))) {
      notFound();
    }
    return {
      page,
      html: htmlOf(page.slug),
      markdown: markdownOf(page.slug),
    };
  })
  .head(({ page }) => docHead(page))
  .page(({ html, markdown, page }) => (
    <DocsShell html={html} markdown={markdown} slug={page.slug} />
  ));

const OTHER_PAGES = DOC_PAGES.filter(({ slug }) => slug !== "start");
