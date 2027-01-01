import { RECHOP_TERMS_VERSION } from "@rechop/server/modules/organizations/constants";
import { Link } from "@teyik0/furin/link";

import { CONTENT } from "../content";
import { InlineText, LegalBlocks } from "../legal/blocks";
import { COMPANY } from "../legal/company";
import { LEGAL } from "../legal/index";
import type { LegalDocument } from "../legal/model";
import type { SiteLocale } from "../lib/site";
import { LOCALES, SITE_URL } from "../lib/site";
import { Logo } from "./logo";

const PATHS = {
  "legal-notice": "/legal-notice",
  terms: "/terms",
  dpa: "/dpa",
  privacy: "/privacy",
  subprocessors: "/subprocessors",
  report: "/report",
} as const satisfies Record<LegalDocument, string>;

export const LEGAL_PATHS = Object.values(PATHS);

const dateOf = (iso: string, locale: SiteLocale) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString(
    locale === "fr" ? "fr-FR" : "en-GB",
    {
      day: "numeric",
      month: "long",
      year: "numeric",
      timeZone: "Europe/Paris",
    },
  );

export const legalHead = (document: LegalDocument, locale: SiteLocale) => {
  const title = `${LEGAL[locale].documents[document].title} — Rechop`;
  return {
    meta: [{ title }, { property: "og:title", content: title }],
    links: [
      { rel: "canonical", href: `${SITE_URL}/${locale}${PATHS[document]}` },
      ...LOCALES.map((code) => ({
        rel: "alternate",
        hrefLang: code,
        href: `${SITE_URL}/${code}${PATHS[document]}`,
      })),
    ],
  };
};

export function LegalLinks({ locale }: { locale: SiteLocale }) {
  const { documents, nav } = LEGAL[locale];
  return (
    <nav aria-label={nav} className="flex basis-full flex-wrap gap-x-5 gap-y-1">
      {Object.entries(PATHS).map(([document, path]) => (
        <Link
          className="text-soft hover:text-saffron py-1 text-sm"
          key={path}
          to={path}
        >
          {documents[document as LegalDocument].title}
        </Link>
      ))}
    </nav>
  );
}

export function LegalPage({
  document,
  locale,
}: {
  document: LegalDocument;
  locale: SiteLocale;
}) {
  const texts = LEGAL[locale];
  const { body, title } = texts.documents[document];
  const { footer } = CONTENT[locale];
  const other = LOCALES.find((code) => code !== locale) ?? locale;
  const versioned = document === "terms" || document === "dpa";
  return (
    <>
      <header className="bg-night text-paper px-gutter flex h-18 items-center gap-2">
        <Link aria-label="Rechop" className="mr-auto" to="/">
          <Logo />
        </Link>
        <Link
          className="hover:text-saffron px-3 py-2 font-semibold uppercase"
          hrefLang={other}
          lang={other}
          locale={other}
          to={PATHS[document]}
        >
          {other}
        </Link>
      </header>
      <main className="bg-paper px-gutter py-16" id="content">
        <article className="mx-auto max-w-180 text-lg leading-relaxed">
          <h1 className="text-title font-extrabold">{title}</h1>
          <p className="text-ink/70 mt-4">
            <InlineText
              missing={texts.missing}
              text={`${versioned ? `${texts.version(RECHOP_TERMS_VERSION)} · ` : ""}${texts.updated(
                COMPANY.effectiveOn
                  ? dateOf(COMPANY.effectiveOn, locale)
                  : `⟦${texts.effective}⟧`,
              )}`}
            />
          </p>
          <LegalBlocks missing={texts.missing} text={body(COMPANY)} />
        </article>
      </main>
      <footer className="bg-night px-gutter text-paper flex flex-wrap items-center justify-between gap-6 py-10">
        <Logo />
        <p className="text-soft mr-auto">{footer.tagline}</p>
        <a
          className="hover:text-saffron py-2 font-semibold"
          href={`mailto:${COMPANY.email}`}
        >
          {footer.contact}
        </a>
        <LegalLinks locale={locale} />
      </footer>
    </>
  );
}
