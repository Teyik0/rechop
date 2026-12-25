import { ParaglideMessage } from "@inlang/paraglide-js-react";
import { Link } from "@teyik0/furin/link";
import { t } from "elysia";
import type { ReactNode } from "react";

import { m } from "../../../paraglide/messages";
import type { Locale } from "../../../paraglide/runtime";

const legalLink =
  (to: "/privacy" | "/terms") =>
  ({ children }: { children?: ReactNode }) => (
    <Link className="underline underline-offset-3" target="_blank" to={to}>
      {children}
    </Link>
  );

export const acceptedTerms = (locale: Locale, termsId: string) =>
  t.Literal(termsId, { error: m.checkout_terms_error({}, { locale }) });

export const TermsLabel = () => (
  <ParaglideMessage
    markup={{ terms: legalLink("/terms") }}
    message={m.checkout_terms_label}
  />
);

export const PrivacyNote = () => (
  <p className="text-mute text-[13px]">
    <ParaglideMessage
      markup={{ privacy: legalLink("/privacy") }}
      message={m.checkout_privacy_note}
    />
  </p>
);
