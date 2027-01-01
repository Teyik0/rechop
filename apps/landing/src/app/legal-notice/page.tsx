import { defineRoute } from "@teyik0/furin";

import { legalHead, LegalPage } from "../../components/legal-page";

export const route = defineRoute("/legal-notice/")
  .config({ mode: "ssg" })
  .head(({ locale }) => legalHead("legal-notice", locale))
  .page(({ locale }) => <LegalPage document="legal-notice" locale={locale} />);
