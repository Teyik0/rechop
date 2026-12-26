import { Button } from "@rechop/ui/components/button";
import { Skeleton } from "@rechop/ui/components/skeleton";
import type { useChat } from "@tanstack/ai-react";
import {
  ArrowRightIcon,
  CheckIcon,
  ShieldAlertIcon,
  XIcon,
} from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";

import type { Change, Shown } from "../lib/chat-changes";
import type { Decisions } from "../lib/chat-mode";
import { stepName } from "../lib/chat-records";
import type { Section } from "../lib/chat-subjects";
import { readChanges } from "../lib/chat-subjects";
import { useLocales } from "../lib/locales";
import { usePriceLists } from "../lib/prices";
import { useStores } from "../lib/stores";

export type Approval = Extract<
  ReturnType<typeof useChat>["interrupts"][number],
  { kind: "server-tool-approval" }
>;

type Decide = (approval: Approval, approved?: boolean) => void;

const SHOWN_AT_FIRST = 8;

const useSections = (approval: Approval, photos: string[]) => {
  const { locale } = useLocales();
  const priceLists = usePriceLists();
  const stores = useStores();
  const [sections, setSections] = useState<Section[]>();
  const read = useEffectEvent(
    async () =>
      await readChanges(approval.toolName, approval.originalArgs, {
        locale,
        photos,
        priceLists,
        stores,
      }),
  );
  useEffect(() => {
    let current = true;
    const show = async () => {
      const found = await read();
      if (current) {
        setSections(found);
      }
    };
    show();
    return () => {
      current = false;
    };
  }, []);
  return sections;
};

function Side({ shown, struck }: { shown: Shown; struck?: boolean }) {
  return (
    <span className="inline-flex max-w-full items-center gap-1.5 align-middle">
      {shown.photo ? (
        <img
          alt=""
          className="bg-muted size-8 shrink-0 rounded border object-cover"
          height={32}
          loading="lazy"
          src={shown.photo}
          width={32}
        />
      ) : null}
      {shown.text ? (
        <span
          className={
            struck
              ? "text-muted-foreground break-words line-through"
              : "font-medium break-words"
          }
        >
          {shown.text}
        </span>
      ) : null}
    </span>
  );
}

function ChangeRow({ change }: { change: Change }) {
  const { after, before, path, removed } = change;
  return (
    <li className="flex flex-col gap-0.5">
      <span className="text-muted-foreground">
        {path.join(" · ")}
        {removed ? <span className="text-destructive"> · removed</span> : null}
      </span>
      <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 whitespace-pre-line">
        {before ? <Side shown={before} struck /> : null}
        {before && after ? (
          <ArrowRightIcon
            aria-label="becomes"
            className="text-muted-foreground size-3 shrink-0"
            role="img"
          />
        ) : null}
        {after ? <Side shown={after} /> : null}
      </span>
    </li>
  );
}

function Changes({ changes }: { changes: Change[] }) {
  const [all, setAll] = useState(false);
  const shown = all ? changes : changes.slice(0, SHOWN_AT_FIRST);
  return (
    <>
      <ul className="flex flex-col gap-1.5">
        {shown.map((change, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: the list is read once and never reordered
          <ChangeRow change={change} key={index} />
        ))}
      </ul>
      {shown.length < changes.length ? (
        <Button
          className="w-fit"
          onClick={() => setAll(true)}
          size="xs"
          variant="outline"
        >
          Show {changes.length - shown.length} more
        </Button>
      ) : null}
    </>
  );
}

function Subject({ photo, title }: Pick<Section, "photo" | "title">) {
  return (
    <span className="flex min-w-0 items-center gap-2">
      {photo ? (
        <img
          alt=""
          className="bg-muted size-8 shrink-0 rounded border object-cover"
          height={32}
          src={photo}
          width={32}
        />
      ) : null}
      <span className="font-medium break-words">{title}</span>
    </span>
  );
}

function Sections({
  erases,
  sections,
}: {
  erases: boolean;
  sections: Section[] | undefined;
}) {
  if (!sections) {
    return <Skeleton className="h-8 w-full" />;
  }
  return (
    <div className="flex max-h-96 flex-col gap-3 overflow-y-auto">
      {sections.map(({ changes, photo, title }, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: the list is read once and never reordered
        <div className="flex flex-col gap-1.5" key={index}>
          {title || photo ? <Subject photo={photo} title={title} /> : null}
          {changes.length > 0 ? <Changes changes={changes} /> : null}
          {changes.length === 0 && !erases ? (
            <p className="text-muted-foreground">Already as asked.</p>
          ) : null}
        </div>
      ))}
    </div>
  );
}

function Answer({
  approval,
  approved,
  decide,
  resuming,
}: {
  approval: Approval;
  approved: boolean | undefined;
  decide: Decide;
  resuming: boolean;
}) {
  if (approval.status === "pending") {
    return (
      <span className="flex shrink-0 gap-1">
        <Button
          aria-label="Reject"
          disabled={resuming}
          onClick={() => decide(approval, false)}
          size="icon-xs"
          title="Reject"
          variant="ghost"
        >
          <XIcon />
        </Button>
        <Button
          aria-label="Approve"
          disabled={resuming}
          onClick={() => decide(approval, true)}
          size="icon-xs"
          title="Approve"
          variant="secondary"
        >
          <CheckIcon />
        </Button>
      </span>
    );
  }
  return (
    <span
      className="text-muted-foreground flex shrink-0 items-center gap-1"
      role="status"
    >
      {approval.status === "staged" || approval.status === "error" ? (
        <>
          {approval.status === "error" && "Not applied"}
          {approval.status === "staged" && (approved ? "Approved" : "Rejected")}
          <Button
            disabled={resuming}
            onClick={() => decide(approval)}
            size="xs"
            variant="ghost"
          >
            Undo
          </Button>
        </>
      ) : (
        "Applying…"
      )}
    </span>
  );
}

const ERASES = /^(?:delete|remove)_/u;

function ApprovalRow({
  approval,
  approved,
  decide,
  photos,
  resuming,
}: {
  approval: Approval;
  approved: boolean | undefined;
  decide: Decide;
  photos: string[];
  resuming: boolean;
}) {
  const erases = ERASES.test(approval.toolName);
  return (
    <div className="flex flex-col gap-2 px-3 py-2">
      <div className="flex min-w-0 items-center gap-2">
        <span
          className={
            erases
              ? "text-destructive min-w-0 flex-1 font-medium"
              : "min-w-0 flex-1 font-medium"
          }
        >
          {stepName(approval.toolName)}
        </span>
        <Answer
          approval={approval}
          approved={approved}
          decide={decide}
          resuming={resuming}
        />
      </div>
      <Sections erases={erases} sections={useSections(approval, photos)} />
      <details className="text-muted-foreground">
        <summary className="hover:text-foreground w-fit cursor-pointer">
          Details
        </summary>
        <pre
          className="bg-muted mt-1 max-h-48 overflow-auto rounded-md p-2 font-mono break-words whitespace-pre-wrap"
          translate="no"
        >
          {JSON.stringify(approval.originalArgs, null, 2)}
        </pre>
      </details>
      {approval.errors.map(({ message }) => (
        <p className="text-destructive" key={message} role="alert">
          {message}
        </p>
      ))}
    </div>
  );
}

export function ToolApprovals({
  approvals,
  decide,
  decisions,
  photos,
  resuming,
}: {
  approvals: Approval[];
  decide: Decide;
  decisions: Decisions;
  photos: string[];
  resuming: boolean;
}) {
  const pending = approvals.filter(({ status }) => status === "pending");
  const left = pending.length || approvals.length;
  const resolveAll = (approved: boolean) => {
    for (const approval of pending) {
      decide(approval, approved);
    }
  };
  if (approvals.length === 0) {
    return null;
  }
  return (
    <section
      aria-label="Changes waiting for approval"
      className="divide-y rounded-lg border text-xs"
    >
      <header className="flex items-center gap-2 px-3 py-2">
        <ShieldAlertIcon
          aria-hidden="true"
          className="text-warning size-3.5 shrink-0"
        />
        <span className="mr-auto font-medium">
          {left === 1 ? "1 change to approve" : `${left} changes to approve`}
        </span>
        {pending.length > 1 ? (
          <>
            <Button
              disabled={resuming}
              onClick={() => resolveAll(false)}
              size="xs"
              variant="outline"
            >
              Reject All
            </Button>
            <Button
              disabled={resuming}
              onClick={() => resolveAll(true)}
              size="xs"
            >
              Approve All
            </Button>
          </>
        ) : null}
      </header>
      {approvals.map((approval) => (
        <ApprovalRow
          approval={approval}
          approved={decisions[approval.id]}
          decide={decide}
          key={approval.id}
          photos={photos}
          resuming={resuming}
        />
      ))}
    </section>
  );
}
