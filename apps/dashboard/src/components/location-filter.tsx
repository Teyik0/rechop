import { Button } from "@rechop/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
  MENU_CONTENT,
  MENU_ITEM,
} from "@rechop/ui/components/dropdown-menu";
import { useQuery } from "@teyik0/furin/client";
import { MapPinIcon } from "lucide-react";

import { api } from "../lib/api";
import { m } from "../paraglide/messages";
import { FilterGroup } from "./filters";

export function LocationFilter({
  onChange,
  value,
}: {
  onChange: (locationId: string | undefined) => void;
  value: string | undefined;
}) {
  const { data: locations = [] } = useQuery(api.locations.get.live());
  if (locations.length < 2 && !value) {
    return null;
  }
  const picked = locations.find(({ id }) => id === value);
  const text = value ? m.common_location_deleted() : m.common_locations_all();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            aria-label={m.common_location({ name: picked?.name ?? text })}
            className="max-w-56"
            variant="outline"
          />
        }
      >
        <MapPinIcon data-icon="inline-start" />
        <span className="truncate">{picked?.name ?? text}</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent className={MENU_CONTENT}>
        <FilterGroup>
          <DropdownMenuRadioGroup
            onValueChange={(next: string) =>
              onChange(next === "all" ? undefined : next)
            }
            value={value ?? "all"}
          >
            <DropdownMenuRadioItem className={MENU_ITEM} value="all">
              {m.common_locations_all()}
            </DropdownMenuRadioItem>
            {locations.map(({ id, name }) => (
              <DropdownMenuRadioItem className={MENU_ITEM} key={id} value={id}>
                <span className="truncate">{name}</span>
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </FilterGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
