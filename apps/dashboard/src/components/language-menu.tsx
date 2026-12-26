import {
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from "@rechop/ui/components/dropdown-menu";
import { Link, useRouter } from "@teyik0/furin/link";
import { CheckIcon } from "lucide-react";

import { pageOf } from "../lib/links";
import { m } from "../paraglide/messages";
import type { Locale } from "../paraglide/runtime";
import { getLocale } from "../paraglide/runtime";

const NAMES = { en: "English", fr: "Français" } satisfies Record<
  Locale,
  string
>;

export function LanguageMenu({ languages }: { languages: readonly Locale[] }) {
  const { currentHref, search } = useRouter();
  const current = getLocale();
  if (languages.length < 2) {
    return null;
  }
  return (
    <>
      <DropdownMenuGroup>
        <DropdownMenuLabel>{m.common_interface_language()}</DropdownMenuLabel>
        {languages.map((code) => (
          <DropdownMenuItem
            key={code}
            render={
              <Link
                aria-current={code === current ? "true" : undefined}
                hrefLang={code}
                lang={code}
                locale={code}
                resetScroll={false}
                search={search}
                to={pageOf(currentHref)}
              />
            }
          >
            {NAMES[code]}
            {code === current ? <CheckIcon className="ml-auto" /> : null}
          </DropdownMenuItem>
        ))}
      </DropdownMenuGroup>
      <DropdownMenuSeparator />
    </>
  );
}
