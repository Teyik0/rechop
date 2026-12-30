import { CheckIcon, CircleIcon } from "lucide-react";

import { UserAvatar } from "../../../../../components/user-avatar";
import type { authClient } from "../../../../../lib/api";
import { formatDate } from "../../../../../lib/format";
import { m } from "../../../../../paraglide/messages";

export function AccountRail({
  checks,
  me,
  onCheck,
}: {
  checks: { label: string; done: boolean; detail: string }[];
  me: (typeof authClient.$Infer.Session)["user"];
  onCheck: () => void;
}) {
  const done = checks.filter((check) => check.done).length;
  return (
    <aside className="flex flex-col gap-4 @3xl/main:sticky @3xl/main:top-16">
      <section className="bg-card flex flex-col gap-3 rounded-xl border p-5">
        <UserAvatar
          className="size-16 text-2xl"
          user={{ ...me, image: me.image ?? null }}
        />
        <div className="grid gap-0.5">
          <h1 className="text-lg font-semibold tracking-tight">
            {me.name || me.email}
          </h1>
          <p className="text-muted-foreground truncate text-sm">{me.email}</p>
          <p className="text-muted-foreground text-sm" suppressHydrationWarning>
            {m.account_member_since({ date: formatDate(me.createdAt) })}
          </p>
        </div>
      </section>
      <section className="bg-card overflow-hidden rounded-xl border">
        <div className="flex items-center gap-2 px-4 pt-4">
          <h2 className="text-sm font-semibold">{m.account_checkup()}</h2>
          <span
            className={`ml-auto rounded-md px-2 py-0.5 text-xs font-medium tabular-nums ${done === checks.length ? "bg-success/10 text-success dark:bg-success/20" : "bg-warning/10 text-warning dark:bg-warning/20"}`}
          >
            {m.account_checkup_done({ done, total: checks.length })}
          </span>
        </div>
        <div aria-hidden="true" className="flex gap-1 px-4 pt-3 pb-2">
          {checks.map(({ label, done: passed }) => (
            <span
              className={`h-1.5 flex-1 rounded-full ${passed ? "bg-success" : "bg-muted"}`}
              key={label}
            />
          ))}
        </div>
        <ul className="divide-y">
          {checks.map(({ label, done: passed, detail }) => (
            <li key={label}>
              <button
                className="hover:bg-muted/50 flex w-full items-center gap-2.5 px-4 py-2.5 text-left text-sm"
                onClick={onCheck}
                type="button"
              >
                {passed ? (
                  <span className="bg-success/15 text-success grid size-5 place-items-center rounded-full">
                    <CheckIcon className="size-3" strokeWidth={3} />
                  </span>
                ) : (
                  <CircleIcon className="text-warning size-5" />
                )}
                {label}
                <span className="text-muted-foreground ml-auto text-xs">
                  {detail}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </section>
    </aside>
  );
}
