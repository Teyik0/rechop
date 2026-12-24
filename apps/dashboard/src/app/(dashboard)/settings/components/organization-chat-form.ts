import * as OrganizationModel from "@rechop/server/modules/organizations/model";

export const organizationFormTool = {
  name: "fill_organization_form",
  starter: {
    label: "Rename my organization",
    prompt: "Rename my organization: ",
  },
  description:
    "Fill the organization name form open in the dashboard. It does not save: the user reviews and saves it. The organization is the merchant's team, behind every store: its name shows at the top of the sidebar and in invitations, never to customers. Renaming a store, such as the one of a country, is update_store, not this form. Send the name exactly as the user gave it.",
  schema: OrganizationModel.renameBody,
};
