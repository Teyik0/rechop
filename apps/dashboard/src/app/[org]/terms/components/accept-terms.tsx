import { Button } from "@rechop/ui/components/button";
import { Checkbox } from "@rechop/ui/components/checkbox";
import { FieldError } from "@rechop/ui/components/field";
import { useState } from "react";

import { RechopTermsLabel } from "../../../../components/rechop-terms-label";
import { SettingsCard } from "../../../../components/settings-card";
import { problemLines } from "../../../../components/toaster";
import { api } from "../../../../lib/api";
import { openPage, organizationPage } from "../../../../lib/links";
import { rechopLegal } from "../../../../lib/rechop-legal";
import { m } from "../../../../paraglide/messages";

export function AcceptTerms({
  accepted,
  from,
  slug,
  version,
}: {
  accepted: number | null;
  from: string;
  slug: string;
  version: number;
}) {
  const [checked, setChecked] = useState(false);
  const [error, setError] = useState<string>();
  const [sending, setSending] = useState(false);
  const accept = async () => {
    if (!checked) {
      setError(m.legal_rechop_missing());
      return;
    }
    setSending(true);
    const { error: refused } = await api.organization.terms.post({ version });
    if (refused) {
      setSending(false);
      setError(
        "code" in refused.value && refused.value.code === "RECHOP_TERMS_CHANGED"
          ? m.legal_rechop_changed()
          : problemLines(refused.value).join(" "),
      );
      return;
    }
    openPage(organizationPage(slug, from), { replace: true });
  };
  return (
    <div className="grid max-w-2xl gap-4">
      <SettingsCard
        description={
          accepted === null
            ? m.legal_rechop_intro_first()
            : m.legal_rechop_intro_new()
        }
        title={m.legal_rechop_heading()}
      >
        <div className="grid gap-4 px-4 pb-4">
          <ul className="text-muted-foreground grid gap-1 text-sm">
            <li>
              <a
                className="hover:text-foreground underline underline-offset-4"
                href={rechopLegal("terms")}
                rel="noopener"
                target="_blank"
              >
                {m.legal_rechop_terms()}
              </a>
            </li>
            <li>
              <a
                className="hover:text-foreground underline underline-offset-4"
                href={rechopLegal("dpa")}
                rel="noopener"
                target="_blank"
              >
                {m.legal_rechop_dpa()}
              </a>
            </li>
            <li>
              <a
                className="hover:text-foreground underline underline-offset-4"
                href={rechopLegal("privacy")}
                rel="noopener"
                target="_blank"
              >
                {m.legal_rechop_privacy()}
              </a>
            </li>
          </ul>
          <div className="flex items-start gap-2">
            <Checkbox
              checked={checked}
              id="rechop-terms"
              onCheckedChange={(value) => {
                setChecked(value);
                setError(undefined);
              }}
            />
            <label className="text-sm leading-snug" htmlFor="rechop-terms">
              <RechopTermsLabel />
            </label>
          </div>
          {error ? <FieldError>{error}</FieldError> : null}
          <Button
            className="justify-self-start"
            disabled={sending}
            onClick={accept}
          >
            {m.legal_rechop_submit()}
          </Button>
        </div>
      </SettingsCard>
    </div>
  );
}
