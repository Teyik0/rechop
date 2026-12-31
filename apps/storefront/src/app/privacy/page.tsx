import { defineRoute, notFound } from "@teyik0/furin";

import { LegalText } from "../../components/legal-text";
import { pageError } from "../../lib/page-error";
import { rechop } from "../../lib/rechop";
import { m } from "../../paraglide/messages";

export const route = defineRoute("/privacy/")
  .config({ mode: "ssr" })
  .loader(async ({ locale }) => {
    const legal = await rechop.legal({ locale });
    if (legal.error) {
      if (legal.error.status === 404) {
        notFound();
      }
      throw pageError(legal.error);
    }
    return { text: legal.data.privacy };
  })
  .head(() => ({ meta: [{ title: m.legal_privacy_title() }] }))
  .page(({ text }) => (
    <LegalText text={text} title={m.legal_privacy_title()} />
  ));
