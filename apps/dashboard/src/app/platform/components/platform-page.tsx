import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@rechop/ui/components/breadcrumb";
import { Button } from "@rechop/ui/components/button";
import { Link } from "@teyik0/furin/link";
import { ArrowLeftIcon } from "lucide-react";
import type { ReactNode } from "react";

import { Logo } from "../../../components/logo";

export function PlatformPage({
  children,
  merchant,
}: {
  children: ReactNode;
  merchant?: string;
}) {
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
        <Button
          aria-label="Back to Dashboard"
          nativeButton={false}
          render={<Link to="/" />}
          variant="outline"
        >
          <ArrowLeftIcon data-icon="inline-start" />
          <span className="hidden sm:inline">Back to Dashboard</span>
        </Button>
      </header>
      <main className="mx-auto flex w-full max-w-7xl flex-1 flex-col gap-5 p-4 sm:p-6">
        {children}
      </main>
    </>
  );
}
