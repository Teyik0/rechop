import { createContext, use } from "react";

export const isPlatformAdmin = ({ role }: { role?: string | null }) =>
  role?.split(",").includes("admin") ?? false;

export const HasDashboardContext = createContext(true);

export const useHasDashboard = () => use(HasDashboardContext);
