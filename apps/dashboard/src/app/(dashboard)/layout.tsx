import {
  SidebarInset,
  SidebarProvider,
} from "@spice-world/ui/components/sidebar";
import { TooltipProvider } from "@spice-world/ui/components/tooltip";
import { defineRoute } from "@teyik0/furin";

import { AppSidebar } from "../../components/app-sidebar";
import { ChatPanel, ChatProvider } from "../../components/chat";
import { Toaster } from "../../components/toaster";
import { authClient } from "../../lib/api";

export const route = defineRoute("/(dashboard)")
  .config({ mode: "ssr" })
  .loader(async ({ cookie, headers, path, redirect }) => {
    const { data: session } = await authClient.getSession({
      query: { disableCookieCache: true },
      fetchOptions: {
        headers: { cookie: headers.cookie ?? "" },
      },
    });
    if (session?.user.role !== "admin") {
      throw redirect("/signin");
    }
    if (!session.user.twoFactorEnabled && path !== "/account") {
      throw redirect("/account?tab=security");
    }
    const sidebarOpen = String(cookie.sidebar_state?.value) !== "false";
    const chatOpen = String(cookie.chat_state?.value) === "true";
    return { user: session.user, sidebarOpen, chatOpen };
  })
  .layout(({ children, sidebarOpen, chatOpen, user }) => (
    <TooltipProvider>
      <SidebarProvider defaultOpen={sidebarOpen}>
        <ChatProvider defaultOpen={chatOpen}>
          <a
            className="focus:bg-background focus:ring-ring sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-md focus:px-3 focus:py-2 focus:text-sm focus:ring-2"
            href="#content"
          >
            Skip to Content
          </a>

          <AppSidebar user={user} />

          <SidebarInset className="@container/main min-w-0" id="content">
            {children}
          </SidebarInset>
          <ChatPanel userId={user.id} />
          <Toaster />
        </ChatProvider>
      </SidebarProvider>
    </TooltipProvider>
  ));
