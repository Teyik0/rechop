import type { languageCode } from "@spice-world/server/modules/locales/model";
import { useLocale } from "@teyik0/furin";
import { Link, useRouter } from "@teyik0/furin/link";

import { m } from "../paraglide/messages";

interface Language {
  code: languageCode;
  name: string;
}

export const languageOf = (code: languageCode): Language => ({
  code,
  name: new Intl.DisplayNames([code], { type: "language" }).of(code) ?? code,
});

const unlocalized = (href: string) => {
  const { pathname } = new URL(href, "http://localhost");
  const rest = pathname.indexOf("/", 1);
  return rest === -1 ? "/" : pathname.slice(rest);
};

export function Languages({ languages }: { languages: Language[] }) {
  const locale = useLocale();
  const { currentHref, search } = useRouter();
  if (languages.length < 2) {
    return null;
  }
  const path = unlocalized(currentHref);
  return (
    <details className="group relative" key={currentHref}>
      <summary
        aria-label={`${m.common_languages()}: ${languages.find(({ code }) => code === locale)?.name ?? locale}`}
        className="flex cursor-pointer list-none items-center gap-1 py-2 underline-offset-4 group-open:before:fixed group-open:before:inset-0 group-open:before:bg-black/35 hover:underline sm:group-open:before:bg-transparent [&::-webkit-details-marker]:hidden"
      >
        {locale}
        <svg
          aria-hidden="true"
          className="size-2 group-open:rotate-180"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          viewBox="0 0 8 8"
        >
          <path d="M1 2.5 4 5.5 7 2.5" />
        </svg>
      </summary>
      <ul
        aria-label={m.common_languages()}
        className="bg-soft text-ink fixed inset-x-0 bottom-0 rounded-t-2xl pt-2 pb-6 normal-case shadow-[0_18px_40px_rgb(0_0_0/0.18)] sm:absolute sm:top-[calc(100%+8px)] sm:right-0 sm:bottom-auto sm:left-auto sm:min-w-[180px] sm:rounded-none sm:py-1.5"
      >
        {languages.map(({ code, name }) => (
          <li key={code}>
            <Link
              aria-current={code === locale ? "true" : undefined}
              className="px-gutter hover:bg-ink/6 flex min-h-12 items-center justify-between text-[13px] capitalize aria-[current]:after:content-['✓'] sm:min-h-0 sm:px-[18px] sm:py-2.5"
              hrefLang={code}
              lang={code}
              locale={code}
              resetScroll={false}
              search={search}
              to={path}
            >
              {name}
            </Link>
          </li>
        ))}
      </ul>
    </details>
  );
}
