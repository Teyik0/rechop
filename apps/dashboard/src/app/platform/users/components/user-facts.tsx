import type * as PlatformModel from "@rechop/server/modules/platform/model";

import { Copyable } from "../../../../components/copyable";
import { Panel } from "../../../../components/panel";
import { UserAvatar } from "../../../../components/user-avatar";
import { formatAgo, formatDate } from "../../../../lib/format";
import { Fact } from "../../components/merchant-facts";
import { LOGIN_METHODS } from "../constants";
import { UserStateBadge } from "./user-state";

export function UserHeader({
  blockReason,
  user,
}: Pick<PlatformModel.userSheet, "blockReason" | "user">) {
  const { email, id, name } = user;
  return (
    <div className="flex items-center gap-4">
      <UserAvatar
        className="size-12 text-lg"
        user={{ id, name, email, image: null }}
      />
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <h1 className="text-2xl font-semibold tracking-tight break-words">
            {name || email}
          </h1>
          <UserStateBadge user={user} />
        </div>
        <Copyable value={email}>
          <span className="text-muted-foreground min-w-0 text-sm break-words">
            {email}
          </span>
        </Copyable>
        {blockReason ? (
          <p className="text-sm break-words">Reason: {blockReason}</p>
        ) : null}
      </div>
    </div>
  );
}

const neverSignedIn = ({ emailVerified, lastSeenAt }: PlatformModel.user) =>
  !(emailVerified || lastSeenAt);

const lastSeen = (user: PlatformModel.user) => {
  if (user.lastSeenAt) {
    return formatAgo(user.lastSeenAt);
  }
  return neverSignedIn(user) ? "Never" : "No open session";
};

export function SignIn({ sheet }: { sheet: PlatformModel.userSheet }) {
  const { fromDashboard, lastLoginMethod, user } = sheet;
  return (
    <Panel title="Sign-In">
      <dl className="divide-y">
        <Fact term="Email">
          {user.emailVerified ? "Verified" : "Not verified"}
        </Fact>
        <Fact term="Two-factor">{user.twoFactorEnabled ? "On" : "Off"}</Fact>
        <Fact term="Last method">
          {lastLoginMethod && !neverSignedIn(user)
            ? (LOGIN_METHODS[lastLoginMethod] ?? lastLoginMethod)
            : "None yet"}
        </Fact>
        <Fact term="Last seen">{lastSeen(user)}</Fact>
        <Fact term="Joined">
          {formatDate(user.createdAt)}
          {fromDashboard ? " from the dashboard" : ""}
        </Fact>
      </dl>
    </Panel>
  );
}
