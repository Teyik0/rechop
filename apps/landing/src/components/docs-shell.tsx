import { useEffect, useState } from "react";

import type { DocPage, DocSlug } from "../lib/doc-pages";
import { DOC_PAGES, docPath, SDK_VERSION } from "../lib/doc-pages";
import { Logo } from "./logo";

const GROUPS = ["Guides", "Reference"] as const;
const COPIED_MS = 1600;
const GITHUB = "https://github.com/Teyik0/rechop/tree/main/packages/sdk";
const NPM = "https://www.npmjs.com/package/@rechop/sdk";

function CopyMarkdown({ markdown }: { markdown: string }) {
  const [copied, setCopied] = useState<boolean | undefined>();
  useEffect(() => {
    if (copied === undefined) {
      return;
    }
    const reset = setTimeout(() => setCopied(undefined), COPIED_MS);
    return () => clearTimeout(reset);
  }, [copied]);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(markdown);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };
  let label = "Copy page as Markdown";
  if (copied === true) {
    label = "Copied";
  } else if (copied === false) {
    label = "Select the page to copy it";
  }
  return (
    <button className="doc-pill" onClick={copy} type="button">
      {label}
    </button>
  );
}

function FrenchNote() {
  const [french, setFrench] = useState(false);
  useEffect(() => {
    setFrench(navigator.languages.some((code) => code.startsWith("fr")));
  }, []);
  if (!french) {
    return null;
  }
  return (
    <p
      className="bg-paper border-cream mb-6 rounded-2xl border px-4 py-3 text-[0.95rem]"
      lang="fr"
    >
      Cette documentation est en anglais, comme le code qu’elle décrit. Les
      messages d’erreur du SDK existent en français :{" "}
      <code>messageOf(error, "fr")</code>.
    </p>
  );
}

function Sidebar({ current }: { current: DocSlug }) {
  return (
    <nav aria-label="Documentation" className="doc-sidebar">
      {GROUPS.map((group) => (
        <div className="contents lg:block" key={group}>
          <p className="text-soft mt-5 mb-1 px-3 text-sm font-semibold max-lg:hidden">
            {group}
          </p>
          {DOC_PAGES.filter((page) => page.group === group).map(
            (page: DocPage) => (
              <a
                aria-current={page.slug === current ? "page" : undefined}
                className="doc-link"
                href={docPath(page.slug)}
                key={page.slug}
              >
                {page.title}
                {"preview" in page ? (
                  <span className="bg-saffron text-night rounded-full px-2 text-xs font-bold">
                    Preview
                  </span>
                ) : null}
              </a>
            ),
          )}
        </div>
      ))}
    </nav>
  );
}

export function DocsShell({
  html,
  markdown,
  slug,
}: {
  html: string;
  markdown: string;
  slug: DocSlug;
}) {
  const index = DOC_PAGES.findIndex((page) => page.slug === slug);
  const previous = DOC_PAGES[index - 1];
  const next = DOC_PAGES[index + 1];
  return (
    <div className="bg-paper min-h-svh">
      <header className="bg-night text-paper px-gutter sticky top-0 z-20 flex h-15 items-center gap-2">
        <a aria-label="Rechop" className="mr-1" href="/">
          <Logo />
        </a>
        <a
          className="hover:text-saffron mr-auto px-2 py-2 font-semibold"
          href="/en/docs"
        >
          Docs
        </a>
        <span
          className="border-line text-soft rounded-full border px-3 py-1 text-sm max-sm:hidden"
          translate="no"
        >
          @rechop/sdk {SDK_VERSION}
        </span>
        <a className="hover:text-saffron px-2 py-2 font-semibold" href={NPM}>
          npm
        </a>
        <a className="hover:text-saffron px-2 py-2 font-semibold" href={GITHUB}>
          GitHub
        </a>
      </header>
      <div className="mx-auto grid max-w-300 lg:grid-cols-[17rem_minmax(0,1fr)]">
        <Sidebar current={slug} />
        <main className="px-gutter min-w-0 py-10 lg:py-14" id="content">
          <FrenchNote />
          <div className="mb-6 flex flex-wrap items-center gap-2">
            <CopyMarkdown markdown={markdown} />
            <a className="doc-pill" href={`/docs/${slug}.md`}>
              View as Markdown
            </a>
          </div>
          <article
            className="doc-body"
            // biome-ignore lint/security/noDangerouslySetInnerHtml: rendered at build from the SDK's own Markdown
            dangerouslySetInnerHTML={{ __html: html }}
          />
          <nav
            aria-label="Pages"
            className="border-cream mt-14 flex flex-wrap justify-between gap-4 border-t pt-6"
          >
            {previous ? (
              <a className="doc-pill" href={docPath(previous.slug)}>
                ← {previous.title}
              </a>
            ) : (
              <span />
            )}
            {next ? (
              <a className="doc-pill" href={docPath(next.slug)}>
                {next.title} →
              </a>
            ) : null}
          </nav>
          <p className="mt-10 text-sm text-[#6f6358]">
            @rechop/sdk and the example shop are under the MIT license; the rest
            of Rechop is source available. From 0.9.1, the pages of an older
            version are in the <code>docs</code> folder of its tag on GitHub.
          </p>
        </main>
      </div>
    </div>
  );
}
