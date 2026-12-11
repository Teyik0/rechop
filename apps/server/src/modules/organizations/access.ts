import { createAccessControl } from "better-auth/plugins/access";
import {
  adminAc,
  defaultStatements,
  memberAc,
  ownerAc,
} from "better-auth/plugins/organization/access";

const apiKeyActions = ["create", "read", "update", "delete"] as const;

export const organizationAccess = createAccessControl({
  ...defaultStatements,
  apiKey: apiKeyActions,
});

export const memberRoles = {
  owner: organizationAccess.newRole({
    ...ownerAc.statements,
    apiKey: apiKeyActions,
  }),
  admin: organizationAccess.newRole({
    ...adminAc.statements,
    apiKey: apiKeyActions,
  }),
  member: organizationAccess.newRole({
    ...memberAc.statements,
    apiKey: ["read"],
  }),
};

export const canManageKeys = (
  role: string,
  action: "create" | "update" | "delete",
) =>
  role.split(",").some(
    (one) =>
      Object.hasOwn(memberRoles, one) &&
      memberRoles[one as keyof typeof memberRoles].authorize({
        apiKey: [action],
      }).success,
  );
