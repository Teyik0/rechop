import type * as PlatformModel from "@rechop/server/modules/platform/model";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@rechop/ui/components/empty";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@rechop/ui/components/table";
import { Link } from "@teyik0/furin/link";

import { roleLabel } from "../../../(dashboard)/settings/team/constants";
import { ROW_LINK } from "../../../../components/row-link";
import { UserAvatar } from "../../../../components/user-avatar";
import { formatAgo, formatDate } from "../../../../lib/format";
import { UserStateBadge } from "./user-state";

const Muted = () => <span className="text-muted-foreground">—</span>;

export function UsersTable({ users }: { users: PlatformModel.user[] }) {
  if (users.length === 0) {
    return (
      <Empty className="border">
        <EmptyHeader>
          <EmptyTitle>No users found</EmptyTitle>
          <EmptyDescription>
            Try another search, or clear the filters.
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }
  return (
    <div className="bg-card overflow-hidden rounded-xl border">
      <Table>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className="pl-4">User</TableHead>
            <TableHead className="hidden md:table-cell">
              Organizations
            </TableHead>
            <TableHead className="pr-4 sm:pr-2">State</TableHead>
            <TableHead className="hidden sm:table-cell">Last Seen</TableHead>
            <TableHead className="hidden pr-4 lg:table-cell">Joined</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {users.map((user) => (
            <UserRow key={user.id} user={user} />
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

function UserRow({ user }: { user: PlatformModel.user }) {
  const { createdAt, email, id, lastSeenAt, name, organizations } = user;
  return (
    <TableRow className="hover:bg-primary/5 has-[a:focus-visible]:bg-primary/5 relative">
      <TableCell className="w-full max-w-0 min-w-44 py-2.5 pl-4 sm:min-w-56">
        <div className="flex items-center gap-3">
          <UserAvatar user={{ id, name, email, image: null }} />
          <div className="grid min-w-0">
            <Link
              className={`truncate font-medium ${ROW_LINK}`}
              params={{ id }}
              to="/platform/users/:id"
            >
              {name || email}
            </Link>
            <span className="text-muted-foreground truncate text-xs">
              {email}
            </span>
          </div>
        </div>
      </TableCell>
      <TableCell className="hidden md:table-cell">
        {organizations.length ? (
          organizations.map((organization) => (
            <span className="block max-w-56 truncate" key={organization.id}>
              {organization.name}{" "}
              <span className="text-muted-foreground text-xs">
                {roleLabel(organization.role)}
              </span>
            </span>
          ))
        ) : (
          <Muted />
        )}
      </TableCell>
      <TableCell className="pr-4 sm:pr-2">
        <UserStateBadge user={user} />
      </TableCell>
      <TableCell className="text-muted-foreground hidden sm:table-cell">
        {lastSeenAt ? (
          <time
            dateTime={new Date(lastSeenAt).toISOString()}
            suppressHydrationWarning
          >
            {formatAgo(lastSeenAt)}
          </time>
        ) : (
          <Muted />
        )}
      </TableCell>
      <TableCell className="text-muted-foreground hidden pr-4 lg:table-cell">
        <time dateTime={new Date(createdAt).toISOString()}>
          {formatDate(createdAt)}
        </time>
      </TableCell>
    </TableRow>
  );
}
