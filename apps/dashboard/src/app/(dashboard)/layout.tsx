import { defaultLocaleOf } from "@rechop/server/modules/locales/resolve";
import { SidebarInset, SidebarProvider } from "@rechop/ui/components/sidebar";
import { TooltipProvider } from "@rechop/ui/components/tooltip";
import { defineRoute } from "@teyik0/furin";

import { AppSidebar } from "../../components/app-sidebar";
import { ChatPanel, ChatProvider } from "../../components/chat";
import { Toaster } from "../../components/toaster";
import { api, authClient } from "../../lib/api";
import { localized, pageOf } from "../../lib/links";
import { LocalesContext } from "../../lib/locales";
import { panelOpen } from "../../lib/panel-state";
import { isPlatformAdmin } from "../../lib/platform";
import { priceGroups, PriceListsContext } from "../../lib/prices";
import { StoresContext } from "../../lib/stores";
import { m } from "../../paraglide/messages";

export const route = defineRoute("/(dashboard)")
  .config({ mode: "ssr" })
  .loader(async ({ cookie, headers, path, redirect }) => {
    const fetchOptions = { headers: { cookie: headers.cookie ?? "" } };
    const [{ data: session }, { data: organizations }, locales, stores] =
      await Promise.all([
        authClient.getSession({
          query: { disableCookieCache: true },
          fetchOptions,
        }),
        authClient.organization.list({ fetchOptions }),
        api.locales.get({ headers: { cookie: headers.cookie } }),
        api.stores.get({ headers: { cookie: headers.cookie } }),
      ]);
    const organization = organizations?.find(
      ({ id }) => id === session?.session.activeOrganizationId,
    );
    if (organizations?.length === 0) {
      throw redirect(
        localized(
          session && isPlatformAdmin(session.user) ? "/platform" : "/welcome",
        ),
      );
    }
    if (!(session && organizations)) {
      throw redirect(localized("/signin"));
    }
    if (!organization) {
      throw redirect(localized("/select-organization"));
    }
    const locked = !session.user.twoFactorEnabled;
    if (locked && pageOf(path) !== "/account") {
      throw redirect(localized("/account?tab=security"));
    }
    if (!locked && locales.error) {
      throw locales.error;
    }
    if (!locked && stores.error) {
      throw stores.error;
    }
    const languages = locales.data ?? [];
    const sidebarOpen = String(cookie.sidebar_state?.value) !== "false";
    const chatOpen = String(cookie.chat_state?.value) === "true";
    return {
      organization,
      organizations,
      user: session.user,
      sidebarOpen,
      chatOpen,
      locales: languages,
      priceLists: priceGroups(stores.data ?? []),
      stores: (stores.data ?? []).map(({ id, name, currency }) => ({
        id,
        name,
        currency,
      })),
      catalogLocale: locked ? "en" : defaultLocaleOf(languages),
    };
  })
  .layout(
    ({
      children,
      locales,
      organization,
      organizations,
      priceLists,
      stores,
      sidebarOpen,
      chatOpen,
      user,
    }) => (
      <LocalesContext value={locales}>
        <PriceListsContext value={priceLists}>
          <StoresContext value={stores}>
            <TooltipProvider>
              <SidebarProvider
                defaultOpen={panelOpen("sidebar_state", sidebarOpen)}
              >
                <ChatProvider defaultOpen={panelOpen("chat_state", chatOpen)}>
                  <a
                    className="focus:bg-background focus:ring-ring sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-md focus:px-3 focus:py-2 focus:text-sm focus:ring-2"
                    href="#content"
                  >
                    {m.common_skip()}
                  </a>

                  <AppSidebar
                    organization={organization}
                    organizations={organizations}
                    user={user}
                  />

                  <SidebarInset
                    className="@container/main min-w-0"
                    id="content"
                  >
                    {children}
                  </SidebarInset>
                  <ChatPanel
                    organizationId={organization.id}
                    userId={user.id}
                  />
                  <Toaster />
                </ChatProvider>
              </SidebarProvider>
            </TooltipProvider>
          </StoresContext>
        </PriceListsContext>
      </LocalesContext>
    ),
  );
