import * as OrganizationModel from "@rechop/server/modules/organizations/model";
import { t } from "@rechop/server/modules/shared";

import { m } from "../../../../../paraglide/messages";

const { name, redirectUri } = OrganizationModel.connectSiteBody.properties;

export const siteFormTool = {
  name: "fill_connected_site_form",
  starter: {
    label: m.chat_start_site,
    prompt: m.chat_start_site_prompt,
  },
  description:
    "Fill the form open in the dashboard that connects the merchant's own website to Rechop, so that the back-office of that site signs in a member of the team and edits the catalog, the photos of the stores or the opening hours of the locations for them. It does not save: the owner reviews it, creates the site and copies its client id and secret once. Connecting an AI agent or an API key is not this form. Fill it as soon as the user asks to connect their website, its back-office or its admin, even without a name: send only what they said, catalog, gallery and hours only when they say what the site edits.",
  schema: t.Object({
    name: t.With(name, {
      description:
        "What the team calls the site, such as the name of its domain or of the restaurant.",
    }),
    redirectUri,
    catalog: t.Boolean({
      description:
        "Whether the site creates, changes and deletes products and categories, with their choices, prices, stock and status.",
    }),
    gallery: t.Boolean({
      description: "Whether the site changes the photos of the stores.",
    }),
    hours: t.Boolean({
      description:
        "Whether the site changes the opening hours of the locations and their special dates, such as holidays.",
    }),
  }),
};
