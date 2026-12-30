import { createContext, use } from "react";

export const OrganizationContext = createContext("");

export const useOrganization = () => use(OrganizationContext);
