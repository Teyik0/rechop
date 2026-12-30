import { ORGANIZATION_SLUG } from "@rechop/server/modules/organizations/constants";
import { t } from "elysia";
import { createContext, use } from "react";

export const organizationSlug = t.String({
  pattern: `^${ORGANIZATION_SLUG}$`,
});

export const OrganizationContext = createContext("");

export const useOrganization = () => use(OrganizationContext);
