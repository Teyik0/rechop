import { createAccessControl } from "better-auth/plugins/access";
import {
  defaultStatements,
  memberAc,
  ownerAc,
} from "better-auth/plugins/organization/access";

export const organizationAccess = createAccessControl({
  ...defaultStatements,
  apiKey: ["create"],
});

export const memberRoles = {
  owner: organizationAccess.newRole({
    ...ownerAc.statements,
    apiKey: ["create"],
  }),
  member: organizationAccess.newRole(memberAc.statements),
};
