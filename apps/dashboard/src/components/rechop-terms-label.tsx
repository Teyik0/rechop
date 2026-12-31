import { ParaglideMessage } from "@inlang/paraglide-js-react";
import type { ReactNode } from "react";

import { rechopLegal } from "../lib/rechop-legal";
import { m } from "../paraglide/messages";

export const legalLink =
  (page: "dpa" | "privacy" | "terms") =>
  ({ children }: { children?: ReactNode }) => (
    <a
      className="hover:text-foreground underline underline-offset-4"
      href={rechopLegal(page)}
      rel="noopener"
      target="_blank"
    >
      {children}
    </a>
  );

export function RechopTermsLabel() {
  return (
    <span>
      <ParaglideMessage
        markup={{ dpa: legalLink("dpa"), terms: legalLink("terms") }}
        message={m.legal_rechop_accept}
      />
    </span>
  );
}
