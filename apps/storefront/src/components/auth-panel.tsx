import { ParaglideMessage } from "@inlang/paraglide-js-react";
import { useLocale } from "@teyik0/furin";
import type { ReactNode } from "react";

import { useSearch } from "../lib/sign-in";
import { m } from "../paraglide/messages";

export const authLink = "text-mute hover:text-ink underline underline-offset-3";

const PERKS = [
  m.auth_panel_perk_orders,
  m.auth_panel_perk_checkout,
  m.auth_panel_perk_early_access,
] as const;

export function AuthPanel({
  children,
  perks = PERKS,
  tab,
  title = (
    <ParaglideMessage
      markup={{ em: ({ children: text }) => <em>{text}</em> }}
      message={m.auth_panel_title}
    />
  ),
}: {
  children: ReactNode;
  perks?: readonly (() => string)[];
  tab?: "/sign-in" | "/sign-up";
  title?: ReactNode;
}) {
  const locale = useLocale();
  const search = useSearch();
  return (
    <>
      <div className="text-soft">
        <p className="text-label uppercase opacity-80">
          {m.auth_panel_eyebrow()}
        </p>
        <h1 className="text-[clamp(34px,9vw,52px)]/none mt-2 font-light tracking-[-0.035em] wrap-anywhere md:mt-3.5 md:mb-8 md:text-[clamp(44px,6vw,84px)] *:[em]:not-italic *:[em]:opacity-70">
          {title}
        </h1>
        <ol className="text-label hidden max-w-[420px] gap-3 uppercase [counter-reset:perk] md:grid">
          {perks.map((perk) => {
            const label = perk();
            return (
              <li
                className="border-soft/28 border-t pt-3 [counter-increment:perk] before:mr-3.5 before:opacity-60 before:content-[counter(perk,decimal-leading-zero)]"
                key={label}
              >
                {label}
              </li>
            );
          })}
        </ol>
      </div>
      <div className="bg-soft text-ink [&_h2]:text-[32px]/none grid gap-5 p-[clamp(20px,3vw,32px)] [&_h2]:font-light [&_h2]:tracking-[-0.035em] [&_h2]:wrap-anywhere *:[a]:justify-self-center *:[a]:text-[13px]">
        {tab ? (
          <nav
            aria-label={m.auth_panel_nav()}
            className="text-label *:border-line *:text-mute *:hover:text-ink *:aria-[current=page]:border-ink *:aria-[current=page]:text-ink grid grid-cols-2 uppercase *:border-b *:pb-3 *:text-center *:aria-[current=page]:border-b-2"
          >
            <a
              aria-current={tab === "/sign-in" ? "page" : undefined}
              href={`/${locale}/sign-in${search}`}
            >
              {m.auth_panel_sign_in()}
            </a>
            <a
              aria-current={tab === "/sign-up" ? "page" : undefined}
              href={`/${locale}/sign-up${search}`}
            >
              {m.auth_panel_sign_up()}
            </a>
          </nav>
        ) : null}
        {children}
      </div>
    </>
  );
}
