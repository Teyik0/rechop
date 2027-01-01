import { defineRoute } from "@teyik0/furin";

import { legalHead, LegalPage } from "../../components/legal-page";

export const route = defineRoute("/dpa/")
  .config({ mode: "ssg" })
  .head(({ locale }) => legalHead("dpa", locale))
  .page(({ locale }) => <LegalPage document="dpa" locale={locale} />);
