import type * as PlatformModel from "@rechop/server/modules/platform/model";
import type { UnwrapSchema } from "elysia";
import { t } from "elysia";

import type { QueryState } from "../../../../components/filters";
import { SearchInput } from "../../../../components/filters";
import { plain } from "../../../../lib/search";
import { FilterButton } from "../../components/filter-button";
import { USER_FILTERS } from "../constants";

const FILTERS = ["NO_STORE", "TWO_FACTOR_OFF", "BLOCKED"] as const;

export const usersQuery = t.Object({
  search: t.Optional(t.String()),
  filter: t.Optional(t.UnionEnum(FILTERS)),
});
export type UsersQuery = UnwrapSchema<typeof usersQuery>;

export const matching = (
  users: PlatformModel.user[],
  { filter, search = "" }: UsersQuery,
) => {
  const words = plain(search);
  return users.filter(
    (user) =>
      (!filter || USER_FILTERS[filter].matches(user)) &&
      plain(
        [
          user.name,
          user.email,
          ...user.organizations.map(({ name }) => name),
        ].join(" "),
      ).includes(words),
  );
};

export function UsersToolbar({
  state: [current, update],
  users,
}: {
  state: QueryState<UsersQuery>;
  users: PlatformModel.user[];
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <SearchInput
        aria-label="Search users"
        className="sm:w-80"
        name="search"
        onSearch={(search) => update({ search })}
        placeholder="Search name, email or merchant…"
        value={current.search}
      />
      <FilterButton
        active={!current.filter}
        label="All"
        onClick={() => update({ filter: undefined })}
        total={users.length}
      />
      {FILTERS.map((filter) => (
        <FilterButton
          active={current.filter === filter}
          key={filter}
          label={USER_FILTERS[filter].label}
          onClick={() => update({ filter })}
          total={users.filter(USER_FILTERS[filter].matches).length}
        />
      ))}
    </div>
  );
}
