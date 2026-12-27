import { asksAnyway } from "@rechop/server/modules/mcp/approvals";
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
import type { Section } from "../lib/chat-subjects";
import { readChanges } from "../lib/chat-subjects";
import { stepName } from "../lib/chat-words";
import { useLocales } from "../lib/locales";
import { usePriceLists } from "../lib/prices";
import { useStores } from "../lib/stores";
import { m } from "../paraglide/messages";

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
  const [sections, setSections] = useState<Section[] | "unreadable">();
  const read = useEffectEvent(async () => {
    try {
      return await readChanges(approval.toolName, approval.originalArgs, {
        locale,
        photos,
        priceLists,
        stores,
      });
    } catch {
      return "unreadable";
    }
  });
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
        {removed ? (
          <span className="text-destructive"> {m.chat_change_removed()}</span>
        ) : null}
      </span>
      <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 whitespace-pre-line">
        {before ? <Side shown={before} struck /> : null}
        {before && after ? (
          <ArrowRightIcon
            aria-label={m.chat_change_becomes()}
            className="text-muted-foreground size-3 shrink-0"
            role="img"
          />
        ) : null}
        {after ? <Side shown={after} /> : null}
      </span>
    </li>
  );
}

const loses = ({ cleared, removed }: Change) => Boolean(cleared || removed);

function Changes({
  changes: read,
  risky,
}: {
  changes: Change[];
  risky: boolean;
}) {
  const [all, setAll] = useState(risky);
  const changes = read.toSorted((a, b) => Number(loses(b)) - Number(loses(a)));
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
          {m.chat_change_more({ count: changes.length - shown.length })}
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
  risky,
  sections,
}: {
  erases: boolean;
  risky: boolean;
  sections: Section[] | undefined;
}) {
  if (!sections) {
    return <Skeleton className="h-8 w-full" />;
  }
  return (
    <div className="flex max-h-96 flex-col gap-3 overflow-y-auto">
      {sections
        .toSorted(
          (a, b) =>
            Number(b.changes.some(loses)) - Number(a.changes.some(loses)),
        )
        .map(({ changes, photo, title }, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: the list is read once and never reordered
          <div className="flex flex-col gap-1.5" key={index}>
            {title || photo ? <Subject photo={photo} title={title} /> : null}
            {changes.length > 0 ? (
              <Changes changes={changes} risky={risky} />
            ) : null}
            {changes.length === 0 && !erases ? (
              <p className="text-muted-foreground">{m.chat_change_none()}</p>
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
          aria-label={m.chat_reject()}
          disabled={resuming}
          onClick={() => decide(approval, false)}
          size="icon-xs"
          title={m.chat_reject()}
          variant="ghost"
        >
          <XIcon />
        </Button>
        <Button
          aria-label={m.chat_approve()}
          disabled={resuming}
          onClick={() => decide(approval, true)}
          size="icon-xs"
          title={m.chat_approve()}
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
          {approval.status === "error" && m.chat_not_applied()}
          {approval.status === "staged" &&
            (approved ? m.chat_approved() : m.chat_rejected())}
          <Button
            disabled={resuming}
            onClick={() => decide(approval)}
            size="xs"
            variant="ghost"
          >
            {m.chat_undo()}
          </Button>
        </>
      ) : (
        m.chat_applying()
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
  const sections = useSections(approval, photos);
  const unreadable = sections === "unreadable";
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
      {unreadable ? (
        <p className="text-destructive">{m.chat_change_unread()}</p>
      ) : (
        <Sections
          erases={erases}
          risky={asksAnyway(approval.toolName, approval.originalArgs)}
          sections={sections}
        />
      )}
      <details className="text-muted-foreground" open={unreadable || undefined}>
        <summary className="hover:text-foreground w-fit cursor-pointer">
          {m.chat_change_details()}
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
      aria-label={m.chat_approvals()}
      className="divide-y rounded-lg border text-xs"
    >
      <header className="flex items-center gap-2 px-3 py-2">
        <ShieldAlertIcon
          aria-hidden="true"
          className="text-warning size-3.5 shrink-0"
        />
        <span className="mr-auto font-medium">
          {m.chat_approvals_count({ count: left })}
        </span>
        {pending.length > 1 ? (
          <>
            <Button
              disabled={resuming}
              onClick={() => resolveAll(false)}
              size="xs"
              variant="outline"
            >
              {m.chat_reject_all()}
            </Button>
            <Button
              disabled={resuming}
              onClick={() => resolveAll(true)}
              size="xs"
            >
              {m.chat_approve_all()}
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
