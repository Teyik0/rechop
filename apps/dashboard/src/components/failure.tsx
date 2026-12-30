import { Button } from "@rechop/ui/components/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@rechop/ui/components/empty";
import type { ErrorProps } from "@teyik0/furin";
import type { ReactNode } from "react";

import { openPage, organizationIn, organizationPage } from "../lib/links";
import { m } from "../paraglide/messages";
import { Logo } from "./logo";

const openHome = () => {
  const organization = organizationIn(window.location.pathname);
  openPage(organization ? organizationPage(organization, "/") : "/");
};

function Failure({
  children,
  hint,
  title,
}: {
  children?: ReactNode;
  hint: string;
  title: string;
}) {
  return (
    <main className="flex min-h-svh">
      <Empty>
        <EmptyHeader>
          <EmptyMedia>
            <Logo className="size-8" />
          </EmptyMedia>
          <EmptyTitle>{title}</EmptyTitle>
          <EmptyDescription>{hint}</EmptyDescription>
        </EmptyHeader>
        <EmptyContent className="flex-row justify-center">
          {children}
          <Button onClick={openHome} variant={children ? "outline" : "default"}>
            {m.common_back_home()}
          </Button>
        </EmptyContent>
      </Empty>
    </main>
  );
}

export function MissingPage() {
  return <Failure hint={m.common_missing_hint()} title={m.common_missing()} />;
}

export function FailedPage({ error, reset }: ErrorProps) {
  return (
    <Failure
      hint={`${m.refusal_unknown()} (${error.digest})`}
      title={m.common_failed()}
    >
      <Button onClick={reset}>{m.common_retry()}</Button>
    </Failure>
  );
}
