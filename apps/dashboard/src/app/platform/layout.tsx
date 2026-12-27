import { defineRoute } from "@teyik0/furin";

import { Toaster } from "../../components/toaster";
import { authClient } from "../../lib/api";
import { localized } from "../../lib/links";
import { HasDashboardContext, isPlatformAdmin } from "../../lib/platform";

export const route = defineRoute("/platform")
  .config({ mode: "ssr" })
  .loader(async ({ headers, redirect }) => {
    const fetchOptions = { headers: { cookie: headers.cookie ?? "" } };
    const [{ data: session }, { data: organizations }] = await Promise.all([
      authClient.getSession({
        query: { disableCookieCache: true },
        fetchOptions,
      }),
      authClient.organization.list({ fetchOptions }),
    ]);
    if (!session) {
      throw redirect(localized("/signin"));
    }
    if (!isPlatformAdmin(session.user)) {
      throw redirect(localized("/"));
    }
    if (!session.user.twoFactorEnabled) {
      throw redirect(localized("/two-factor/setup"));
    }
    return { hasDashboard: organizations?.length !== 0 };
  })
  .layout(({ children, hasDashboard }) => (
    <HasDashboardContext value={hasDashboard}>
      <div className="@container/main flex min-h-svh flex-col">{children}</div>
      <Toaster />
    </HasDashboardContext>
  ));
