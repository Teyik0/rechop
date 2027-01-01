import { defineRoute } from "@teyik0/furin";

import { legalHead, LegalPage } from "../../components/legal-page";

export const route = defineRoute("/report/")
  .config({ mode: "ssg" })
  .head(({ locale }) => legalHead("report", locale))
  .page(({ locale }) => <LegalPage document="report" locale={locale} />);
