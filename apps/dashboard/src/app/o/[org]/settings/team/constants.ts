import type * as OrganizationModel from "@rechop/server/modules/organizations/model";

import { m } from "../../../../../paraglide/messages";

export const ROLES: {
  value: OrganizationModel.memberRole;
  label: () => string;
  description: () => string;
}[] = [
  {
    value: "member",
    label: m.team_member,
    description: m.team_member_note,
  },
  {
    value: "owner",
    label: m.team_owner,
    description: m.team_owner_note,
  },
];

export const roleLabel = (role: OrganizationModel.memberRole) =>
  ROLES.find(({ value }) => value === role)?.label();
