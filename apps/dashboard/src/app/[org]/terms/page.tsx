import { defineRoute } from "@teyik0/furin";
import { t } from "elysia";

import { Page } from "../../../components/page";
import { api } from "../../../lib/api";
import { localized, organizationPage } from "../../../lib/links";
import { m } from "../../../paraglide/messages";
import { AcceptTerms } from "./components/accept-terms";
import { INSIDE } from "./constants";

export const route = defineRoute("/$org/terms/")
  .config({
    mode: "ssr",
    params: t.Object({ org: t.String() }),
    query: t.Object({ from: t.Optional(t.String()) }),
  })
  .loader(async ({ headers: { cookie }, params, query, redirect }) => {
    const { data, error } = await api.organization.terms.get({
      headers: { cookie },
    });
    if (error) {
      throw error;
    }
    if (!data.owner || data.accepted === data.version) {
      throw redirect(localized(organizationPage(params.org, "/")));
    }
    const from =
      query.from && INSIDE.test(query.from) && query.from !== "/terms"
        ? query.from
        : "/";
    return { from, terms: data };
  })
  .head(() => ({ meta: [{ title: `${m.legal_rechop_title()} — Rechop` }] }))
  .page(({ from, organization, terms }) => (
    <Page title={m.legal_rechop_title()}>
      <AcceptTerms
        accepted={terms.accepted}
        from={from}
        slug={organization.slug}
        version={terms.version}
      />
    </Page>
  ));
