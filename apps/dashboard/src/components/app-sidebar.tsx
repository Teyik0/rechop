import {
  Avatar,
  AvatarFallback,
  AvatarImage,
} from "@spice-world/ui/components/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@spice-world/ui/components/dropdown-menu";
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
} from "@spice-world/ui/components/sidebar";
import { Link, useNavigate, useRouter } from "@teyik0/furin/link";
import {
  BoxesIcon,
  ChartSplineIcon,
  ChevronsUpDownIcon,
  CircleUserIcon,
  LanguagesIcon,
  LogOutIcon,
  MoonIcon,
  ReceiptTextIcon,
  SunIcon,
  TicketPercentIcon,
  UsersIcon,
  WarehouseIcon,
} from "lucide-react";
import { useState } from "react";

import { authClient } from "../lib/api";
import { chatStorage } from "./chat";
import { LanguagesDialog } from "./languages-dialog";
import { Logo } from "./logo";
import { useTheme } from "./theme";

const NAV = [
  { title: "Dashboard", to: "/", icon: ChartSplineIcon },
  { title: "Orders", to: "/orders", icon: ReceiptTextIcon },
  { title: "Products", to: "/products", icon: BoxesIcon },
  { title: "Stocks", to: "/stocks", icon: WarehouseIcon },
  { title: "Discounts", to: "/discounts", icon: TicketPercentIcon },
  { title: "Users", to: "/users", icon: UsersIcon },
] as const;

export function AppSidebar({
  user,
}: {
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
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton render={<Link to="/" />} size="lg">
              <Logo className="size-8! shrink-0" />
              <span className="grid leading-tight">
                <span className="truncate font-semibold">Spice World</span>
                <span className="text-muted-foreground truncate text-xs">
                  Back Office
                </span>
              </span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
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
      <LanguagesDialog onOpenChange={setLanguagesOpen} open={languagesOpen} />
    </Sidebar>
  );
}
