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
} from "@rechop/ui/components/sidebar";
import { Link, useNavigate, useRouter } from "@teyik0/furin/link";
import {
  BoxesIcon,
  ChartSplineIcon,
  ChevronsUpDownIcon,
  CircleUserIcon,
  CreditCardIcon,
  GlobeIcon,
  LanguagesIcon,
  LogOutIcon,
  MapPinIcon,
  MoonIcon,
  PackageIcon,
  ReceiptTextIcon,
  SunIcon,
  TicketPercentIcon,
  TruckIcon,
  UserCogIcon,
  UsersIcon,
  WarehouseIcon,
} from "lucide-react";
import { useState } from "react";

import { authClient } from "../lib/api";
import { chatStorage } from "./chat";
import { LanguagesDialog } from "./languages-dialog";
import type { Organization } from "./organization-switcher";
import { OrganizationSwitcher } from "./organization-switcher";
import { useTheme } from "./theme";

const NAV = [
  { title: "Dashboard", to: "/", icon: ChartSplineIcon },
  { title: "Orders", to: "/orders", icon: ReceiptTextIcon },
  { title: "Parcels", to: "/parcels", icon: PackageIcon },
  { title: "Products", to: "/products", icon: BoxesIcon },
  { title: "Stocks", to: "/stocks", icon: WarehouseIcon },
  { title: "Locations", to: "/locations", icon: MapPinIcon },
  { title: "Shipping", to: "/shipping", icon: TruckIcon },
  { title: "Domains", to: "/domains", icon: GlobeIcon },
  { title: "Discounts", to: "/discounts", icon: TicketPercentIcon },
  { title: "Customers", to: "/customers", icon: UsersIcon },
  { title: "Payments", to: "/payments", icon: CreditCardIcon },
  { title: "Team", to: "/team", icon: UserCogIcon },
] as const;

export function AppSidebar({
  organization,
  organizations,
  user,
}: {
  organization: Organization;
  organizations: Organization[];
  user: (typeof authClient.$Infer.Session)["user"];
}) {
  const [path] = useRouter().currentHref.split("?");
  const navigate = useNavigate();
  const { theme, setTheme } = useTheme();
  const [languagesOpen, setLanguagesOpen] = useState(false);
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
            {NAV.map((item) => (
              <SidebarMenuItem key={item.to}>
                <SidebarMenuButton
                  disabled={!user.twoFactorEnabled}
                  isActive={
                    item.to === "/"
                      ? path === "/"
                      : path === item.to || path?.startsWith(`${item.to}/`)
                  }
                  render={
                    user.twoFactorEnabled ? <Link to={item.to} /> : undefined
                  }
                  tooltip={user.twoFactorEnabled ? item.title : undefined}
                >
                  <item.icon />
                  <span>{item.title}</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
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
                side="right"
              >
                <DropdownMenuGroup>
                  <DropdownMenuItem
                    render={
                      <Link
                        search={
                          user.twoFactorEnabled ? {} : { tab: "security" }
                        }
                        to="/account"
                      />
                    }
                  >
                    <CircleUserIcon />
                    Account
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    disabled={!user.twoFactorEnabled}
                    onClick={() => setLanguagesOpen(true)}
                  >
                    <LanguagesIcon />
                    Languages
                  </DropdownMenuItem>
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
                      chatStorage.removeItem(user.id);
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
      {user.twoFactorEnabled ? (
        <LanguagesDialog onOpenChange={setLanguagesOpen} open={languagesOpen} />
      ) : null}
    </Sidebar>
  );
}
