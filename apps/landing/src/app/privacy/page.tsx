import { defineRoute } from "@teyik0/furin";

import { legalHead, LegalPage } from "../../components/legal-page";

export const route = defineRoute("/privacy/")
  .config({ mode: "ssg" })
  .head(({ locale }) => legalHead("privacy", locale))
  .page(({ locale }) => <LegalPage document="privacy" locale={locale} />);
