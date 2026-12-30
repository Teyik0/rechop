import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@rechop/ui/components/dropdown-menu";
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@rechop/ui/components/sidebar";
import { CheckIcon, ChevronsUpDownIcon } from "lucide-react";
import { useTransition } from "react";
import { toast } from "sonner";

import type { Organization } from "../lib/api";
import { authClient } from "../lib/api";
import { localized, organizationPage } from "../lib/links";
import { m } from "../paraglide/messages";
import { Link } from "./link";
import { Logo } from "./logo";

function OrganizationName({ organization }: { organization: Organization }) {
  return (
    <>
      <Logo className="size-8! shrink-0" />
      <span className="grid flex-1 text-left leading-tight">
        <span className="truncate font-semibold">{organization.name}</span>
        <span className="text-muted-foreground truncate text-xs">
          {m.common_back_office()}
        </span>
      </span>
    </>
  );
}

export function OrganizationSwitcher({
  organization,
  organizations,
}: {
  organization: Organization;
  organizations: Organization[];
}) {
  const [pending, startTransition] = useTransition();

  const select = ({ id: organizationId, slug }: Organization) => {
    startTransition(async () => {
      const { error } = await authClient.organization.setActive({
        organizationId,
      });
      if (error) {
        toast.error(error.message ?? m.common_switch_failed());
        return;
      }
      window.location.assign(localized(organizationPage(slug, "/")));
    });
  };

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        {organizations.length > 1 ? (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={<SidebarMenuButton disabled={pending} size="lg" />}
            >
              <OrganizationName organization={organization} />
              <ChevronsUpDownIcon className="ml-auto" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="min-w-56">
              <DropdownMenuGroup>
                <DropdownMenuLabel>
                  {m.common_organizations()}
                </DropdownMenuLabel>
                {organizations.map((one) => (
                  <DropdownMenuItem
                    key={one.id}
                    onClick={() =>
                      one.id === organization.id ? null : select(one)
                    }
                  >
                    <span className="truncate">{one.name}</span>
                    {one.id === organization.id ? (
                      <CheckIcon className="ml-auto" />
                    ) : null}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : (
          <SidebarMenuButton render={<Link to="/" />} size="lg">
            <OrganizationName organization={organization} />
          </SidebarMenuButton>
        )}
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
