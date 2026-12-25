import type * as OrganizationModel from "@rechop/server/modules/organizations/model";

export const ROLES: {
  value: OrganizationModel.memberRole;
  label: string;
  description: string;
}[] = [
  {
    value: "member",
    label: "Member",
    description: "Runs the stores: orders, refunds, products, prices, stock.",
  },
  {
    value: "owner",
    label: "Owner",
    description:
      "Also creates stores, manages the team and the API keys, and can remove other owners.",
  },
];

export const roleLabel = (role: OrganizationModel.memberRole) =>
  ROLES.find(({ value }) => value === role)?.label;
