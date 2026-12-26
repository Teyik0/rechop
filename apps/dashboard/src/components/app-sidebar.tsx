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
import { chatStorage } from "../lib/chat-storage";
import { isPlatformAdmin } from "../lib/platform";
import type { Organization } from "./organization-switcher";
import { OrganizationSwitcher } from "./organization-switcher";
import { useTheme } from "./theme";

const NAV = [
  { title: "Dashboard", to: "/", icon: ChartSplineIcon },
  { title: "Orders", to: "/orders", icon: ReceiptTextIcon },
  { title: "Products", to: "/products", icon: BoxesIcon },
  { title: "Stocks", to: "/stocks", icon: WarehouseIcon },
  { title: "Customers", to: "/customers", icon: UsersIcon },
  { title: "Discounts", to: "/discounts", icon: TicketPercentIcon },
] as const;

const SETTINGS_NAV = [
  { title: "Organization", to: "/settings", icon: BuildingIcon },
  { title: "Stores", to: "/settings/stores", icon: StoreIcon },
  { title: "Team", to: "/settings/team", icon: UserCogIcon },
  { title: "Legal", to: "/settings/legal", icon: ScaleIcon },
  { title: "Locations", to: "/settings/locations", icon: MapPinIcon },
  { title: "Shipping", to: "/settings/shipping", icon: TruckIcon },
  { title: "Domains", to: "/settings/domains", icon: GlobeIcon },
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
  organization,
  organizations,
  user,
}: {
  organization: Organization;
  organizations: Organization[];
  user: (typeof authClient.$Infer.Session)["user"];
}) {
  const [path = "/"] = useRouter().currentHref.split("?");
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
                title="Back"
                to="/"
              />
            ) : null}
            {(inSettings ? SETTINGS_NAV : NAV).map((item) => (
              <NavItem
                {...item}
                active={isWithin(path, item.to)}
                key={item.to}
                locked={locked}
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
                    Account
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    disabled={locked}
                    render={locked ? undefined : <Link to="/settings" />}
                  >
                    <SettingsIcon />
                    Settings
                  </DropdownMenuItem>
                  {!locked && isPlatformAdmin(user) ? (
                    <DropdownMenuItem render={<Link to="/platform" />}>
                      <ShieldIcon />
                      Platform
                    </DropdownMenuItem>
                  ) : null}
                  <DropdownMenuItem
                    onClick={() =>
                      setTheme(theme === "dark" ? "light" : "dark")
                    }
                  >
                    {theme === "dark" ? <SunIcon /> : <MoonIcon />}
                    {theme === "dark" ? "Light Mode" : "Dark Mode"}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={async () => {
                      await authClient.signOut();
                      await chatStorage.removeItem(user.id);
                      await navigate({ to: "/signin" });
                    }}
                  >
                    <LogOutIcon />
                    Log Out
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
