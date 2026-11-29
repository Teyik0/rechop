import type * as UserModel from "@spice-world/server/modules/users/model";
import {
  Avatar,
  AvatarFallback,
  AvatarImage,
} from "@spice-world/ui/components/avatar";
import { Badge } from "@spice-world/ui/components/badge";
import { ShieldIcon } from "lucide-react";

const hue = (id: string) =>
  [...id].reduce((sum, char) => sum + char.charCodeAt(0), 0) % 360;

export function UserAvatar({
  className,
  user,
}: {
  className?: string;
  user: Pick<UserModel.userListItem, "id" | "image" | "name" | "email">;
}) {
  const label = user.name || user.email || "?";
  const initials = label
    .split(" ")
    .map((part) => part[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
  return (
    <Avatar className={`rounded-lg after:rounded-lg ${className ?? ""}`}>
      <AvatarImage
        alt=""
        className="rounded-lg"
        src={user.image ?? undefined}
      />
      <AvatarFallback
        className="rounded-lg text-[0.85em] font-semibold"
        style={{
          background: `oklch(0.9 0.06 ${hue(user.id)})`,
          color: `oklch(0.42 0.1 ${hue(user.id)})`,
        }}
      >
        {initials}
      </AvatarFallback>
    </Avatar>
  );
}

export function RoleBadge({ role }: { role: string }) {
  return role === "admin" ? (
    <Badge className="bg-primary/15 text-foreground rounded-md">
      <ShieldIcon className="text-primary" />
      Admin
    </Badge>
  ) : (
    <Badge className="rounded-md" variant="secondary">
      Customer
    </Badge>
  );
}

export function Stats({
  items,
}: {
  items: { label: string; value: string; hint?: string }[];
}) {
  return (
    <dl className="bg-border grid grid-cols-2 gap-px overflow-hidden rounded-xl border md:grid-cols-4">
      {items.map(({ label, value, hint }) => (
        <div className="bg-card px-4 py-3" key={label}>
          <dt className="text-muted-foreground text-xs">{label}</dt>
          <dd className="mt-0.5 flex items-baseline gap-1.5 text-xl font-semibold tracking-tight tabular-nums">
            {value}
            {hint ? (
              <span className="text-muted-foreground text-xs font-normal">
                {hint}
              </span>
            ) : null}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function BannedBadge() {
  return (
    <Badge className="rounded-md" variant="destructive">
      Banned
    </Badge>
  );
}
