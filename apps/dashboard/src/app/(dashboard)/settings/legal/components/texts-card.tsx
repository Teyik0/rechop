import type * as LegalModel from "@rechop/server/modules/legal/model";
import { Badge } from "@rechop/ui/components/badge";
import { Link } from "@teyik0/furin/link";
import { ChevronRightIcon } from "lucide-react";

import { ROW_LINK } from "../../../../../components/row-link";
import { SettingsCard } from "../../../../../components/settings-card";
import { formatDate, languageName } from "../../../../../lib/format";
import { useLocales } from "../../../../../lib/locales";
import { LEGAL_TEXTS } from "../constants";

export function TextsCard({
  identityAt,
  missing,
  texts,
}: LegalModel.listResult & { identityAt: Date | undefined }) {
  const { locales } = useLocales();
  const rows = locales.flatMap(({ code }) =>
    LEGAL_TEXTS.map(({ kind, path, title }) => {
      const isIt = (one: Pick<LegalModel.publishBody, "kind" | "locale">) =>
        one.kind === kind && one.locale === code;
      const published = texts.find(isIt);
      return {
        code,
        missing: missing.some(isIt),
        outdated: !!(
          published &&
          identityAt &&
          published.createdAt < identityAt
        ),
        path,
        published,
        title,
      };
    }),
  );
  return (
    <SettingsCard
      description="What a customer accepts before they pay, and what you do with their data. The same texts serve every store. A store refuses checkout in a language while one of its texts is missing."
      title="Terms and Privacy"
    >
      <ul className="divide-y border-t">
        {rows.map(
          ({ code, missing: needed, outdated, path, published, title }) => (
            <li
              className="hover:bg-muted/50 relative flex items-center gap-4 px-4 py-3 text-sm"
              key={`${path}:${code}`}
            >
              <div className="grid min-w-0 flex-1 gap-0.5">
                <Link
                  className={`font-medium ${ROW_LINK}`}
                  params={{ kind: path, language: code }}
                  to="/settings/legal/:kind/:language"
                >
                  {title}
                  <span className="text-muted-foreground font-normal">
                    {" "}
                    · {languageName(code)}
                  </span>
                </Link>
                <span className="text-muted-foreground text-xs">
                  {published
                    ? `Version ${published.version}, published ${formatDate(published.createdAt)}${outdated ? ", before your current legal identity: publish it again if it names the old one, or says otherwise about VAT" : ""}`
                    : "Start from a draft filled in with your business"}
                </span>
              </div>
              {needed ? <Badge variant="destructive">Missing</Badge> : null}
              {outdated ? <Badge variant="secondary">To Check</Badge> : null}
              {needed || published ? null : (
                <Badge variant="secondary">Not published</Badge>
              )}
              <ChevronRightIcon
                aria-hidden="true"
                className="text-muted-foreground size-4"
              />
            </li>
          ),
        )}
      </ul>
    </SettingsCard>
  );
}
