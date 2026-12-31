import { defineRoute } from "@teyik0/furin";

import { legalHead, LegalPage } from "../../components/legal-page";

export const route = defineRoute("/terms/")
  .config({ mode: "ssg" })
  .head(({ locale }) => legalHead("terms", locale))
  .page(({ locale }) => <LegalPage document="terms" locale={locale} />);
