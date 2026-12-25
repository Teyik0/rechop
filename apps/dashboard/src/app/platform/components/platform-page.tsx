import { Button } from "@rechop/ui/components/button";
import { Link, useNavigate } from "@teyik0/furin/link";
import { ArrowLeftIcon, LogOutIcon } from "lucide-react";
import type { ReactNode } from "react";

import { Logo } from "../../../components/logo";
import { authClient } from "../../../lib/api";
import { useHasDashboard } from "../../../lib/platform";

const SECTIONS = [
  { label: "Merchants", to: "/platform" },
  { label: "Users", to: "/platform/users" },
] as const;

export function PlatformPage({
  children,
  section,
  sheet = false,
}: {
  children: ReactNode;
  section: (typeof SECTIONS)[number]["label"];
  sheet?: boolean;
}) {
  const hasDashboard = useHasDashboard();
  return (
    <>
      <header className="bg-background/85 sticky top-0 z-10 flex h-14 shrink-0 items-center gap-3 border-b px-4 backdrop-blur-sm sm:px-6">
        <Logo className="size-7 shrink-0" />
        <span className="hidden text-sm font-semibold sm:inline">Platform</span>
        <nav
          aria-label="Platform"
          className="flex min-w-0 flex-1 gap-4 self-stretch text-sm sm:ml-3"
        >
          {SECTIONS.map(({ label, to }) => (
            <Link
              aria-current={label === section ? "page" : undefined}
              className="text-muted-foreground hover:text-foreground aria-[current=page]:border-primary aria-[current=page]:text-foreground focus-visible:ring-ring flex items-center border-y-2 border-transparent px-0.5 focus-visible:ring-2 focus-visible:outline-none focus-visible:ring-inset aria-[current=page]:border-t-transparent aria-[current=page]:font-semibold"
              key={to}
              to={to}
            >
              {label}
            </Link>
          ))}
        </nav>
        {hasDashboard ? <BackToDashboard /> : <LogOut />}
      </header>
      <main className="mx-auto flex w-full max-w-7xl flex-1 flex-col gap-5 p-4 sm:p-6">
        {sheet ? <BackToList section={section} /> : null}
        {children}
      </main>
    </>
  );
}

function BackToList({ section }: { section: string }) {
  const list = SECTIONS.find(({ label }) => label === section);
  return list ? (
    <Link
      className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1.5 self-start text-sm underline-offset-4 hover:underline"
      to={list.to}
    >
      <ArrowLeftIcon aria-hidden="true" className="size-3.5" />
      All {list.label}
    </Link>
  ) : null;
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
