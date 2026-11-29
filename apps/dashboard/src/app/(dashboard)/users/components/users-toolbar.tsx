import * as UserModel from "@spice-world/server/modules/users/model";
import { Input } from "@spice-world/ui/components/input";
import {
  ToggleGroup,
  ToggleGroupItem,
} from "@spice-world/ui/components/toggle-group";
import { useNavigate } from "@teyik0/furin/link";
import type { UnwrapSchema } from "elysia";
import { t } from "elysia";
import { SearchIcon } from "lucide-react";
import {
  useEffect,
  useOptimistic,
  useRef,
  useState,
  useTransition,
} from "react";

import { formatCount } from "../../../../lib/format";

export const usersQuery = t.Pick(UserModel.getQuery, ["search", "filter"], {
  additionalProperties: false,
});
export type UsersQuery = UnwrapSchema<typeof usersQuery>;

const FILTERS = [
  ["all", "All"],
  ["user", "Customers"],
  ["admin", "Admins"],
  ["banned", "Banned"],
] as const;

export function UsersToolbar({
  facets,
  query,
}: {
  facets: UserModel.facets;
  query: UsersQuery;
}) {
  const navigate = useNavigate();
  const [, startTransition] = useTransition();
  const [current, setCurrent] = useOptimistic(
    query,
    (state, patch: UsersQuery) => ({ ...state, ...patch }),
  );
  const latest = useRef(current);
  useEffect(() => {
    latest.current = current;
  });
  const update = (patch: UsersQuery) => {
    const next = { ...latest.current, ...patch };
    latest.current = next;
    startTransition(async () => {
      setCurrent(patch);
      await navigate({ to: "/users", search: next, replace: true });
    });
  };
  const [search, setSearch] = useState(query.search ?? "");
  const [shown, setShown] = useState(query.search);
  if (query.search !== shown) {
    setShown(query.search);
    if (query.search !== (search.trim() || undefined)) {
      setSearch(query.search ?? "");
    }
  }
  const debounce = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(debounce.current), []);

  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="relative w-full sm:w-72">
        <SearchIcon className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2" />
        <Input
          aria-label="Search users"
          autoComplete="off"
          className="bg-card pl-8"
          name="search"
          onChange={(e) => {
            setSearch(e.target.value);
            clearTimeout(debounce.current);
            const next = e.target.value.trim() || undefined;
            debounce.current = setTimeout(() => update({ search: next }), 300);
          }}
          placeholder="Search name or email…"
          spellCheck={false}
          type="search"
          value={search}
        />
      </div>
      <ToggleGroup
        aria-label="Filter users"
        className="bg-muted max-w-full overflow-x-auto p-0.5"
        onValueChange={([value]) => {
          const filter = FILTERS.find(([key]) => key === value)?.[0];
          if (filter) {
            update({ filter: filter === "all" ? undefined : filter });
          }
        }}
        spacing={0.5}
        value={[current.filter ?? "all"]}
      >
        {FILTERS.map(([key, label]) => (
          <ToggleGroupItem
            className="text-muted-foreground aria-pressed:bg-background aria-pressed:text-foreground h-7 aria-pressed:shadow-xs"
            key={key}
            value={key}
          >
            {label}
            <span className="text-muted-foreground text-xs tabular-nums">
              {formatCount(facets[key])}
            </span>
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </div>
  );
}
