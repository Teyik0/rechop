import { defineRoute } from "@teyik0/furin";

import { legalHead, LegalPage } from "../../components/legal-page";

export const route = defineRoute("/subprocessors/")
  .config({ mode: "ssg" })
  .head(({ locale }) => legalHead("subprocessors", locale))
  .page(({ locale }) => <LegalPage document="subprocessors" locale={locale} />);
