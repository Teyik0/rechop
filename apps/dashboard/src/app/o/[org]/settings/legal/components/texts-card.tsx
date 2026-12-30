import type * as LegalModel from "@rechop/server/modules/legal/model";
import { Badge } from "@rechop/ui/components/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@rechop/ui/components/card";
import { ChevronRightIcon } from "lucide-react";

import { Link } from "../../../../../../components/link";
import { ROW_LINK } from "../../../../../../components/row-link";
import { formatDate, languageName } from "../../../../../../lib/format";
import { useLocales } from "../../../../../../lib/locales";
import { m } from "../../../../../../paraglide/messages";
import { LEGAL_TEXTS, titleOf } from "../constants";

const stateOf = (published?: LegalModel.listResult["texts"][number]) =>
  published
    ? m.legal_text_row({
        date: formatDate(published.createdAt),
        version: published.version,
      })
    : m.legal_text_row_draft();

export function TextsCard({
  identityAt,
  missing,
  texts,
}: LegalModel.listResult & { identityAt: Date | undefined }) {
  const { locales } = useLocales();
  const rows = locales.flatMap(({ code }) =>
    LEGAL_TEXTS.map(({ kind, path }) => {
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
        title: titleOf(kind),
      };
    }),
  );
  return (
    <Card className="pb-0">
      <CardHeader>
        <CardTitle>{m.legal_texts()}</CardTitle>
        <CardDescription>{m.legal_texts_note()}</CardDescription>
      </CardHeader>
      {rows.some(({ outdated }) => outdated) ? (
        <CardContent>
          <p className="border-warning/40 text-muted-foreground rounded-lg border px-3 py-2 text-xs text-pretty">
            {m.legal_texts_outdated()}
          </p>
        </CardContent>
      ) : null}
      <ul className="divide-y border-t">
        {rows.map(
          ({ code, missing: needed, outdated, path, published, title }) => (
            <li
              className="hover:bg-muted/50 relative flex items-center gap-4 px-4 py-3 text-sm"
              key={`${path}:${code}`}
            >
              <div className="grid min-w-0 flex-1 justify-items-start gap-1">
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
                  {stateOf(published)}
                </span>
                {needed ? (
                  <Badge variant="destructive">{m.legal_missing()}</Badge>
                ) : null}
                {outdated ? (
                  <Badge variant="secondary">{m.legal_to_check()}</Badge>
                ) : null}
                {needed || published ? null : (
                  <Badge variant="secondary">{m.legal_not_published()}</Badge>
                )}
              </div>
              <ChevronRightIcon
                aria-hidden="true"
                className="text-muted-foreground size-4"
              />
            </li>
          ),
        )}
      </ul>
    </Card>
  );
}
