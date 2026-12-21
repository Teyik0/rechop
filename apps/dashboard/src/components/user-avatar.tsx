import {
  Avatar,
  AvatarFallback,
  AvatarImage,
} from "@rechop/ui/components/avatar";

const hue = (id: string) =>
  [...id].reduce((sum, char) => sum + char.charCodeAt(0), 0) % 360;

export function UserAvatar({
  className,
  user,
}: {
  className?: string;
  user: {
    email: string | null;
    id: string;
    image: string | null;
    name: string | null;
  };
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
