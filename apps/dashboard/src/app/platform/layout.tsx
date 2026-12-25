import { defineRoute } from "@teyik0/furin";

import { authClient } from "../../lib/api";

export const route = defineRoute("/platform")
  .config({ mode: "ssr" })
  .loader(async ({ headers, redirect }) => {
    const { data: session } = await authClient.getSession({
      query: { disableCookieCache: true },
      fetchOptions: { headers: { cookie: headers.cookie ?? "" } },
    });
    if (!session) {
      throw redirect("/signin");
    }
    if (!session.user.role?.split(",").includes("admin")) {
      throw redirect("/");
    }
    if (!session.user.twoFactorEnabled) {
      throw redirect("/account?tab=security");
    }
    return {};
  })
  .layout(({ children }) => (
    <div className="@container/main flex min-h-svh flex-col">{children}</div>
  ));
