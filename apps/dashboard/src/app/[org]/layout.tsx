import { defaultLocaleOf } from "@rechop/server/modules/locales/resolve";
import { SidebarInset, SidebarProvider } from "@rechop/ui/components/sidebar";
import { TooltipProvider } from "@rechop/ui/components/tooltip";
import { defineRoute } from "@teyik0/furin";
import { t } from "elysia";

import { AppSidebar } from "../../components/app-sidebar";
import { ChatPanel, ChatProvider } from "../../components/chat";
import { FailedPage, MissingPage } from "../../components/failure";
import { OneOrganization } from "../../components/one-organization";
import { Toaster } from "../../components/toaster";
import { api, organizationsOf } from "../../lib/api";
import { localized, organizationPage, screenOf } from "../../lib/links";
import { LocalesContext } from "../../lib/locales";
import { panelOpen } from "../../lib/panel-state";
import { priceGroups, PriceListsContext } from "../../lib/prices";
import { StoresContext } from "../../lib/stores";
import { m } from "../../paraglide/messages";

export const route = defineRoute("/$org")
  .config({ mode: "ssr", params: t.Object({ org: t.String() }) })
  .loader(async ({ cookie, headers, params, path, redirect }) => {
    const [entry, locales, stores, terms] = await Promise.all([
      organizationsOf(headers.cookie ?? ""),
      api.locales.get({ headers: { cookie: headers.cookie } }),
      api.stores.get({ headers: { cookie: headers.cookie } }),
      api.organization.terms.get({ headers: { cookie: headers.cookie } }),
    ]);
    if ("elsewhere" in entry) {
      throw redirect(localized(entry.elsewhere));
    }
    const { organizations, session } = entry;
    const organization = organizations.find(({ slug }) => slug === params.org);
    if (!organization) {
      throw redirect(localized("/select-organization"));
    }
    const locked = !session.user.twoFactorEnabled;
    if (locked && screenOf(path) !== "/account") {
      throw redirect(
        localized(organizationPage(params.org, "/account?tab=security")),
      );
    }
    if (!locked && terms.error) {
      throw terms.error;
    }
    const screen = screenOf(path);
    if (
      terms.data?.owner &&
      terms.data.accepted !== terms.data.version &&
      screen !== "/terms" &&
      screen !== "/account"
    ) {
      throw redirect(
        localized(
          organizationPage(
            params.org,
            `/terms?${new URLSearchParams({ from: screen })}`,
          ),
        ),
      );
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
      accepting: screen === "/terms",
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
  .notFound(MissingPage)
  .error(FailedPage)
  .layout(
    ({
      accepting,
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
      <OneOrganization slug={organization.slug}>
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
                    {accepting ? null : (
                      <ChatPanel
                        organizationId={organization.id}
                        userId={user.id}
                      />
                    )}
                    <Toaster />
                  </ChatProvider>
                </SidebarProvider>
              </TooltipProvider>
            </StoresContext>
          </PriceListsContext>
        </LocalesContext>
      </OneOrganization>
    ),
  );
