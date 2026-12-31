import { defineRoute } from "@teyik0/furin";
import { t } from "elysia";

import { Page } from "../../../components/page";
import { api } from "../../../lib/api";
import { localized, organizationPage } from "../../../lib/links";
import { m } from "../../../paraglide/messages";
import { AcceptTerms } from "./components/accept-terms";

export const route = defineRoute("/$org/terms/")
  .config({ mode: "ssr", params: t.Object({ org: t.String() }) })
  .loader(async ({ headers: { cookie }, params, redirect }) => {
    const { data, error } = await api.organization.terms.get({
      headers: { cookie },
    });
    if (error) {
      throw error;
    }
    if (!data.owner || data.accepted === data.version) {
      throw redirect(localized(organizationPage(params.org, "/")));
    }
    return { terms: data };
  })
  .head(() => ({ meta: [{ title: `${m.legal_rechop_title()} — Rechop` }] }))
  .page(({ organization, terms }) => (
    <Page title={m.legal_rechop_title()}>
      <AcceptTerms
        accepted={terms.accepted}
        slug={organization.slug}
        version={terms.version}
      />
    </Page>
  ));
