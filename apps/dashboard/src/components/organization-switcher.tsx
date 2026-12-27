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
import { Link, useRouter } from "@teyik0/furin/link";
import { CheckIcon, ChevronsUpDownIcon } from "lucide-react";
import { useTransition } from "react";
import { toast } from "sonner";

import { authClient } from "../lib/api";
import { m } from "../paraglide/messages";
import { useHoldMessages } from "./chat";
import { Logo } from "./logo";

export type Organization = NonNullable<
  Awaited<ReturnType<typeof authClient.organization.list>>["data"]
>[number];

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
  const { refresh } = useRouter();
  const holdMessages = useHoldMessages();
  const [pending, startTransition] = useTransition();

  const select = (organizationId: string) => {
    holdMessages();
    startTransition(async () => {
      const { error } = await authClient.organization.setActive({
        organizationId,
      });
      if (error) {
        toast.error(error.message ?? m.common_switch_failed());
        return;
      }
      await refresh();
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
                {organizations.map(({ id, name }) => (
                  <DropdownMenuItem
                    key={id}
                    onClick={() => (id === organization.id ? null : select(id))}
                  >
                    <span className="truncate">{name}</span>
                    {id === organization.id ? (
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
