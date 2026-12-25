import type * as PlatformModel from "@rechop/server/modules/platform/model";
import { Badge } from "@rechop/ui/components/badge";
import { Link } from "@teyik0/furin/link";
import { ShieldCheckIcon } from "lucide-react";
import type { ReactNode } from "react";

import { ACCOUNT_STATUS } from "../../(dashboard)/settings/constants";
import { roleLabel } from "../../(dashboard)/settings/team/constants";
import { Panel } from "../../../components/panel";
import { ROW_LINK } from "../../../components/row-link";
import { UserAvatar } from "../../../components/user-avatar";
import { formatAgo, formatCount, formatDate } from "../../../lib/format";

export function Fact({
  children,
  term,
}: {
  children: ReactNode;
  term: string;
}) {
  return (
    <div className="flex items-center justify-between gap-4 px-4 py-2.5 text-sm">
      <dt className="text-muted-foreground">{term}</dt>
      <dd className="text-right" suppressHydrationWarning>
        {children}
      </dd>
    </div>
  );
}

export function Payments({
  merchant: { firstSaleAt, lastSaleAt, payment },
}: {
  merchant: PlatformModel.merchant;
}) {
  const status = payment && ACCOUNT_STATUS[payment.status];
  return (
    <Panel title="Payments">
      <dl className="divide-y">
        <Fact term="Stripe account">
          {status ? (
            <Badge variant={status.tone}>{status.label}</Badge>
          ) : (
            "Not opened"
          )}
        </Fact>
        <Fact term="First sale">
          {firstSaleAt ? formatDate(firstSaleAt) : "None yet"}
        </Fact>
        <Fact term="Last sale">
          {lastSaleAt ? formatAgo(lastSaleAt) : "None yet"}
        </Fact>
      </dl>
    </Panel>
  );
}

export const Team = ({
  members,
}: Pick<PlatformModel.merchantSheet, "members">) => (
  <Panel title="Team">
    <ul className="divide-y">
      {members.map(({ email, id, name, role, twoFactorEnabled, userId }) => (
        <li
          className="hover:bg-primary/5 has-[a:focus-visible]:bg-primary/5 relative flex items-center gap-3 px-4 py-2.5"
          key={id}
        >
          <UserAvatar user={{ id, name, email, image: null }} />
          <div className="grid min-w-0 flex-1 text-sm">
            <Link
              className={`truncate font-medium ${ROW_LINK}`}
              params={{ id: userId }}
              to="/platform/users/:id"
            >
              {name}
            </Link>
            <span className="text-muted-foreground truncate text-xs">
              {roleLabel(role)} · {email}
            </span>
          </div>
          {twoFactorEnabled ? (
            <span className="text-muted-foreground inline-flex shrink-0 items-center gap-1 text-xs">
              <ShieldCheckIcon aria-hidden="true" className="size-3.5" />
              2FA on
            </span>
          ) : (
            <span className="text-warning shrink-0 text-xs font-medium">
              2FA off
            </span>
          )}
        </li>
      ))}
    </ul>
  </Panel>
);

export const AssistantToday = ({
  max,
  used,
}: PlatformModel.merchantSheet["assistant"]) => (
  <Panel title="Assistant Today">
    <div className="grid gap-2.5 px-4 py-3.5 text-sm">
      <p>
        <span className="font-semibold tabular-nums">{formatCount(used)}</span>{" "}
        <span className="text-muted-foreground">
          of {formatCount(max)} messages
        </span>
      </p>
      <span
        aria-hidden="true"
        className="bg-muted h-1.5 overflow-hidden rounded-full"
      >
        <span
          className="bg-primary block h-full rounded-full"
          style={{ width: `${Math.min(100, (used / max) * 100)}%` }}
        />
      </span>
    </div>
  </Panel>
);
