import type * as LocationModel from "@rechop/server/modules/locations/model";
import type { storeListItem } from "@rechop/server/modules/stores/model";
import { Checkbox } from "@rechop/ui/components/checkbox";
import { Field, FieldError } from "@rechop/ui/components/field";

import { formatList } from "../../../../../../lib/format";
import { m } from "../../../../../../paraglide/messages";
import { soldAfter } from "./location-draft";

const soldOut = (
  location: LocationModel.locationResult,
  locations: LocationModel.locationResult[],
  store: storeListItem,
  sells: boolean,
) => {
  const others = store.locations.filter((id) => id !== location.id);
  const next = sells ? [...others, location.id] : others;
  return (
    sells !== location.stores.includes(store.id) &&
    next.length > 0 &&
    next.every((id) => !locations.find((one) => one.id === id)?.holdsStock)
  );
};

export function SoldByField({
  location,
  locations,
  onChange,
  problem,
  stores,
  value,
}: {
  location: LocationModel.locationResult;
  locations: LocationModel.locationResult[];
  onChange: (stores: string[]) => void;
  problem?: string;
  stores: storeListItem[];
  value: string[];
}) {
  const emptied = stores.filter((store) =>
    soldOut(location, locations, store, value.includes(store.id)),
  );
  return (
    <Field data-invalid={problem !== undefined}>
      <div className="-m-1 grid max-h-72 gap-1 overflow-y-auto p-1">
        {stores.map((store) => (
          <label
            className="flex min-h-7 min-w-0 items-center gap-2 text-sm"
            key={store.id}
          >
            <Checkbox
              checked={value.includes(store.id)}
              name="stores"
              onCheckedChange={(checked) =>
                onChange(
                  soldAfter(
                    value,
                    { [checked ? "add" : "remove"]: [store.id] },
                    stores,
                  ),
                )
              }
            />
            <span className="truncate">{store.name}</span>
            {store.locations.every((id) => id === location.id) ? (
              <span className="text-muted-foreground shrink-0 rounded bg-current/12 px-1.5 text-[11px] leading-5 font-medium">
                {m.locations_only_location()}
              </span>
            ) : null}
          </label>
        ))}
      </div>
      <p className="text-warning text-sm empty:hidden" role="status">
        {emptied.length
          ? m.locations_emptied({
              stores: formatList(emptied.map(({ name }) => name)),
            })
          : null}
      </p>
      <FieldError errors={problem ? [{ message: problem }] : []} />
    </Field>
  );
}
