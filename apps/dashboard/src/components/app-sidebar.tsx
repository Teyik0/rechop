import {
  Avatar,
  AvatarFallback,
  AvatarImage,
} from "@rechop/ui/components/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@rechop/ui/components/dropdown-menu";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  useSidebar,
} from "@rechop/ui/components/sidebar";
import { Link, useNavigate, useRouter } from "@teyik0/furin/link";
import type { LucideIcon } from "lucide-react";
import {
  ArrowLeftIcon,
  BoxesIcon,
  BuildingIcon,
  ChartSplineIcon,
  ChevronsUpDownIcon,
  CircleUserIcon,
  GlobeIcon,
  LogOutIcon,
  MapPinIcon,
  MoonIcon,
  ReceiptTextIcon,
  ScaleIcon,
  SettingsIcon,
  ShieldIcon,
  StoreIcon,
  SunIcon,
  TicketPercentIcon,
  TruckIcon,
  UserCogIcon,
  UsersIcon,
  WarehouseIcon,
} from "lucide-react";

import { authClient } from "../lib/api";
import { pageOf } from "../lib/links";
import { isPlatformAdmin } from "../lib/platform";
import { m } from "../paraglide/messages";
import type { Locale } from "../paraglide/runtime";
import { chatStorage } from "./chat";
import { LanguageMenu } from "./language-menu";
import type { Organization } from "./organization-switcher";
import { OrganizationSwitcher } from "./organization-switcher";
import { useTheme } from "./theme";

const NAV = [
  { title: m.common_nav_home, to: "/", icon: ChartSplineIcon },
  { title: m.common_nav_orders, to: "/orders", icon: ReceiptTextIcon },
  { title: m.common_nav_products, to: "/products", icon: BoxesIcon },
  { title: m.common_nav_stocks, to: "/stocks", icon: WarehouseIcon },
  { title: m.common_nav_customers, to: "/customers", icon: UsersIcon },
  { title: m.common_nav_discounts, to: "/discounts", icon: TicketPercentIcon },
] as const;

const SETTINGS_NAV = [
  { title: m.common_nav_organization, to: "/settings", icon: BuildingIcon },
  { title: m.common_nav_stores, to: "/settings/stores", icon: StoreIcon },
  { title: m.common_nav_team, to: "/settings/team", icon: UserCogIcon },
  { title: m.common_nav_legal, to: "/settings/legal", icon: ScaleIcon },
  {
    title: m.common_nav_locations,
    to: "/settings/locations",
    icon: MapPinIcon,
  },
  { title: m.common_nav_shipping, to: "/settings/shipping", icon: TruckIcon },
  { title: m.common_nav_domains, to: "/settings/domains", icon: GlobeIcon },
] as const;

const ROOTS: string[] = ["/", "/settings"];

const isWithin = (path: string, to: string) =>
  path === to || (!ROOTS.includes(to) && path.startsWith(`${to}/`));

function NavItem({
  active = false,
  icon: Icon,
  keepsMenuOpen = false,
  locked,
  title,
  to,
}: {
  active?: boolean;
  icon: LucideIcon;
  keepsMenuOpen?: boolean;
  locked: boolean;
  title: string;
  to: (typeof NAV | typeof SETTINGS_NAV)[number]["to"];
}) {
  const { setOpenMobile } = useSidebar();
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        disabled={locked}
        isActive={active}
        onClick={keepsMenuOpen ? undefined : () => setOpenMobile(false)}
        render={locked ? undefined : <Link to={to} />}
        tooltip={locked ? undefined : title}
      >
        <Icon />
        <span>{title}</span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

export function AppSidebar({
  languages,
  organization,
  organizations,
  user,
}: {
  languages: readonly Locale[];
  organization: Organization;
  organizations: Organization[];
  user: (typeof authClient.$Infer.Session)["user"];
}) {
  const path = pageOf(useRouter().currentHref);
  const locked = !user.twoFactorEnabled;
  const inSettings = path === "/settings" || path.startsWith("/settings/");
  const navigate = useNavigate();
  const { isMobile } = useSidebar();
  const { theme, setTheme } = useTheme();
  const initials = user.name
    .split(" ")
    .map((part) => part[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

  return (
    <Sidebar collapsible="icon" variant="inset">
      <SidebarHeader>
        <OrganizationSwitcher
          organization={organization}
          organizations={organizations}
        />
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarMenu className="gap-1">
            {inSettings ? (
              <NavItem
                icon={ArrowLeftIcon}
                keepsMenuOpen
                locked={locked}
                title={m.common_back()}
                to="/"
              />
            ) : null}
            {(inSettings ? SETTINGS_NAV : NAV).map((item) => (
              <NavItem
                active={isWithin(path, item.to)}
                icon={item.icon}
                key={item.to}
                locked={locked}
                title={item.title()}
                to={item.to}
              />
            ))}
          </SidebarMenu>
        </SidebarGroup>
      </SidebarContent>
      <SidebarFooter>
        <SidebarMenu>
          <SidebarMenuItem>
            <DropdownMenu>
              <DropdownMenuTrigger render={<SidebarMenuButton size="lg" />}>
                <Avatar className="size-8 rounded-lg">
                  <AvatarImage alt="" src={user.image ?? undefined} />
                  <AvatarFallback className="rounded-lg">
                    {initials}
                  </AvatarFallback>
                </Avatar>
                <span className="grid flex-1 text-left text-sm leading-tight">
                  <span className="truncate font-medium">{user.name}</span>
                  <span className="text-muted-foreground truncate text-xs">
                    {user.email}
                  </span>
                </span>
                <ChevronsUpDownIcon className="ml-auto" />
              </DropdownMenuTrigger>
              <DropdownMenuContent
                align="end"
                className="min-w-56"
                side={isMobile ? "top" : "right"}
              >
                <LanguageMenu languages={languages} />
                <DropdownMenuGroup>
                  <DropdownMenuItem
                    render={
                      <Link
                        search={locked ? { tab: "security" } : {}}
                        to="/account"
                      />
                    }
                  >
                    <CircleUserIcon />
                    {m.common_nav_account()}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    disabled={locked}
                    render={locked ? undefined : <Link to="/settings" />}
                  >
                    <SettingsIcon />
                    {m.common_nav_settings()}
                  </DropdownMenuItem>
                  {!locked && isPlatformAdmin(user) ? (
                    <DropdownMenuItem render={<Link to="/platform" />}>
                      <ShieldIcon />
                      {m.common_nav_platform()}
                    </DropdownMenuItem>
                  ) : null}
                  <DropdownMenuItem
                    onClick={() =>
                      setTheme(theme === "dark" ? "light" : "dark")
                    }
                  >
                    {theme === "dark" ? <SunIcon /> : <MoonIcon />}
                    {theme === "dark"
                      ? m.common_light_mode()
                      : m.common_dark_mode()}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={async () => {
                      await authClient.signOut();
                      chatStorage.removeItem(user.id);
                      await navigate({ to: "/signin" });
                    }}
                  >
                    <LogOutIcon />
                    {m.common_sign_out()}
                  </DropdownMenuItem>
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}
