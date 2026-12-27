import { cn } from "@rechop/ui/lib/utils";
import { Link } from "@teyik0/furin/link";
import type { ReactNode } from "react";

import type { Page } from "../lib/chat-records";
import { writtenBy } from "../lib/chat-records";
import { stepName } from "../lib/chat-words";
import { useLocales } from "../lib/locales";
import { m } from "../paraglide/messages";

const DOTS = {
  done: "bg-success",
  failed: "bg-destructive",
  rejected: "bg-destructive",
  running: "bg-warning animate-pulse motion-reduce:animate-none",
};

export type StepState = keyof typeof DOTS;

function RecordLink({
  children,
  onOpen,
  page,
}: {
  children: ReactNode;
  onOpen: () => void;
  page: Page;
}) {
  const shown = {
    children,
    className: "text-foreground truncate underline underline-offset-2",
    onClick: onOpen,
  };
  switch (page.to) {
    case "/discounts/:id":
      return <Link {...page} {...shown} />;
    case "/products/:slug":
      return <Link {...page} {...shown} />;
    case "/settings/locations/:id":
      return <Link {...page} {...shown} />;
    case "/settings/stores/:id":
      return <Link {...page} {...shown} />;
    case "/stocks":
      return <Link {...page} {...shown} />;
    case "/products":
      return <Link {...page} {...shown} />;
    default:
      return <Link {...page} {...shown} />;
  }
}

const filledIn = (output: unknown) =>
  typeof output === "object" &&
  output !== null &&
  "filled" in output &&
  Array.isArray(output.filled)
    ? output.filled
    : [];

export function ChatStep({
  name,
  onOpen,
  output,
  state,
}: {
  name: string;
  onOpen: () => void;
  output: unknown;
  state: StepState;
}) {
  const { locale } = useLocales();
  const written =
    state === "done" ? writtenBy(name, output, locale) : undefined;
  const filled = filledIn(output);
  return (
    <span className="text-muted-foreground inline-flex w-fit max-w-full items-center gap-x-1.5 rounded-md border px-1.5 py-0.5 text-xs">
      <span
        aria-hidden="true"
        className={cn("size-1.5 shrink-0 rounded-full", DOTS[state])}
      />
      <span className="shrink-0">{stepName(name)}</span>
      {written?.name && !written.page ? (
        <span className="text-foreground truncate">{written.name}</span>
      ) : null}
      {written?.name && written.page ? (
        <RecordLink onOpen={onOpen} page={written.page}>
          {written.name}
        </RecordLink>
      ) : null}
      {state === "rejected" ? <span>{m.chat_call_rejected()}</span> : null}
      {state === "failed" ? <span>{m.chat_call_failed()}</span> : null}
      {filled.length > 0 ? (
        <span className="truncate">· {filled.join(", ")}</span>
      ) : null}
    </span>
  );
}
