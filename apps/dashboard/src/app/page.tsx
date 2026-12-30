import { defineRoute } from "@teyik0/furin";

import { organizationsOf } from "../lib/api";
import { localized, organizationPage } from "../lib/links";

export const route = defineRoute("/")
  .config({ mode: "ssr" })
  .loader(async ({ headers, redirect }) => {
    const entry = await organizationsOf(headers.cookie ?? "");
    if ("elsewhere" in entry) {
      throw redirect(localized(entry.elsewhere));
    }
    const { activeOrganizationId } = entry.session.session;
    const last = entry.organizations.find(
      ({ id }) => id === activeOrganizationId,
    );
    throw redirect(
      localized(
        last ? organizationPage(last.slug, "/") : "/select-organization",
      ),
    );
  })
  .page(() => null);
