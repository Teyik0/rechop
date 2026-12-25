import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@rechop/ui/components/breadcrumb";
import { Button } from "@rechop/ui/components/button";
import { Link, useNavigate } from "@teyik0/furin/link";
import { ArrowLeftIcon, LogOutIcon } from "lucide-react";
import type { ReactNode } from "react";

import { Logo } from "../../../components/logo";
import { authClient } from "../../../lib/api";
import { useHasDashboard } from "../../../lib/platform";

export function PlatformPage({
  children,
  merchant,
}: {
  children: ReactNode;
  merchant?: string;
}) {
  const hasDashboard = useHasDashboard();
  return (
    <>
      <header className="bg-background/85 sticky top-0 z-10 flex h-14 shrink-0 items-center gap-3 border-b px-4 backdrop-blur-sm sm:px-6">
        <Logo className="size-7 shrink-0" />
        <Breadcrumb className="min-w-0 flex-1">
          <BreadcrumbList className="flex-nowrap">
            <BreadcrumbItem>
              {merchant ? (
                <BreadcrumbLink render={<Link to="/platform" />}>
                  Platform
                </BreadcrumbLink>
              ) : (
                <BreadcrumbPage className="font-semibold">
                  Platform
                </BreadcrumbPage>
              )}
            </BreadcrumbItem>
            {merchant ? (
              <>
                <BreadcrumbSeparator>/</BreadcrumbSeparator>
                <BreadcrumbItem className="min-w-0">
                  <BreadcrumbPage className="truncate font-medium">
                    {merchant}
                  </BreadcrumbPage>
                </BreadcrumbItem>
              </>
            ) : null}
          </BreadcrumbList>
        </Breadcrumb>
        {hasDashboard ? <BackToDashboard /> : <LogOut />}
      </header>
      <main className="mx-auto flex w-full max-w-7xl flex-1 flex-col gap-5 p-4 sm:p-6">
        {children}
      </main>
    </>
  );
}

function BackToDashboard() {
  return (
    <Button
      aria-label="Back to Dashboard"
      nativeButton={false}
      render={<Link to="/" />}
      variant="outline"
    >
      <ArrowLeftIcon data-icon="inline-start" />
      <span className="hidden sm:inline">Back to Dashboard</span>
    </Button>
  );
}

function LogOut() {
  const navigate = useNavigate();
  return (
    <Button
      aria-label="Log Out"
      onClick={async () => {
        await authClient.signOut();
        await navigate({ to: "/signin" });
      }}
      variant="outline"
    >
      <LogOutIcon data-icon="inline-start" />
      <span className="hidden sm:inline">Log Out</span>
    </Button>
  );
}
