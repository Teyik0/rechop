import type { languageCode } from "@spice-world/server/modules/locales/model";
import { useLocale } from "@teyik0/furin";
import { Link, useRouter } from "@teyik0/furin/link";

import { m } from "../paraglide/messages";

const nameOf = (code: languageCode) =>
  new Intl.DisplayNames([code], { type: "language" }).of(code) ?? code;

const unlocalized = (href: string) => {
  const { pathname } = new URL(href, "http://localhost");
  const rest = pathname.indexOf("/", 1);
  return rest === -1 ? "/" : pathname.slice(rest);
};

export function Languages({ languages }: { languages: languageCode[] }) {
  const locale = useLocale();
  const { currentHref } = useRouter();
  if (languages.length < 2) {
    return null;
  }
  const path = unlocalized(currentHref);
  return (
    <nav aria-label={m.common_languages()}>
      <ul className="text-label flex flex-wrap gap-x-4 gap-y-1 uppercase">
        {languages.map((code) => (
          <li key={code}>
            <Link
              aria-current={code === locale ? "true" : undefined}
              className="text-ash hover:text-bone aria-[current]:text-bone underline-offset-4 hover:underline"
              hrefLang={code}
              lang={code}
              locale={code}
              to={path}
            >
              {nameOf(code)}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
