import { defineRoute, notFound } from "@teyik0/furin";

import { LegalText } from "../../components/legal-text";
import { api } from "../../lib/api";
import { m } from "../../paraglide/messages";

export const route = defineRoute("/privacy/")
  .config({ mode: "ssr" })
  .loader(async ({ locale, site }) => {
    const { data: store, error } = await api.stores.host({ host: site }).get();
    if (error) {
      if (error.status === 404) {
        notFound();
      }
      throw error;
    }
    const legal = await api
      .stores({ storeId: store.id })
      .legal.get({ query: { locale } });
    if (legal.error) {
      throw legal.error;
    }
    return { text: legal.data.privacy };
  })
  .head(() => ({ meta: [{ title: m.legal_privacy_title() }] }))
  .page(({ text }) => (
    <LegalText text={text} title={m.legal_privacy_title()} />
  ));
