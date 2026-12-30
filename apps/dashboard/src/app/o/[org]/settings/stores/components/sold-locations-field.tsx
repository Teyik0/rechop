import type * as LocationModel from "@rechop/server/modules/locations/model";
import { Button } from "@rechop/ui/components/button";
import { Checkbox } from "@rechop/ui/components/checkbox";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
} from "@rechop/ui/components/field";
import { ArrowDownIcon, ArrowUpIcon } from "lucide-react";
import type { ReactNode } from "react";

import { formatList } from "../../../../../../lib/format";
import { m } from "../../../../../../paraglide/messages";

const swapped = (sold: string[], index: number, by: -1 | 1) => {
  const moved = [...sold];
  moved.splice(index + by, 0, ...moved.splice(index, 1));
  return moved;
};

export function SoldLocationsField({
  after = 0,
  errors,
  label,
  locations,
  onChange,
  sold,
}: {
  after?: number;
  errors: ({ message?: string } | undefined)[];
  label: ReactNode;
  locations: LocationModel.locationResult[];
  onChange: (sold: string[]) => void;
  sold: string[];
}) {
  const chosen = sold.flatMap((id) =>
    locations.filter((location) => location.id === id),
  );
  const ids = chosen.map(({ id }) => id);
  const listed = [
    ...chosen,
    ...locations.filter(({ id }) => !ids.includes(id)),
  ];
  const ordered = chosen.length + after > 1;
  const empty = chosen.length > 0 && chosen.every((one) => !one.holdsStock);
  return (
    <Field data-invalid={errors.length > 0}>
      <FieldLabel required>{label}</FieldLabel>
      <div className="-m-1 grid max-h-72 gap-1 overflow-y-auto p-1">
        {listed.map(({ holdsStock, id, name }) => {
          const index = ids.indexOf(id);
          return (
            <div className="flex min-h-7 items-center gap-2" key={id}>
              <label className="flex min-w-0 items-center gap-2 text-sm">
                <Checkbox
                  checked={index >= 0}
                  name="locations"
                  onCheckedChange={(checked) =>
                    onChange(
                      checked
                        ? [...ids, id]
                        : ids.filter((other) => other !== id),
                    )
                  }
                />
                {ordered && index >= 0 ? (
                  <span className="bg-muted text-muted-foreground grid size-5 shrink-0 place-items-center rounded text-xs tabular-nums">
                    {index + after + 1}
                  </span>
                ) : null}
                <span className="truncate">{name}</span>
                {holdsStock ? null : (
                  <span className="text-muted-foreground shrink-0 rounded bg-current/12 px-1.5 text-[11px] leading-5 font-medium">
                    {m.stores_location_empty()}
                  </span>
                )}
              </label>
              {chosen.length > 1 && index >= 0 ? (
                <span className="ml-auto flex shrink-0 gap-0.5">
                  <Button
                    aria-label={m.stores_move_up({ name })}
                    className="aria-disabled:opacity-50"
                    disabled={index === 0}
                    focusableWhenDisabled
                    onClick={() => onChange(swapped(ids, index, -1))}
                    size="icon-sm"
                    type="button"
                    variant="ghost"
                  >
                    <ArrowUpIcon />
                  </Button>
                  <Button
                    aria-label={m.stores_move_down({ name })}
                    className="aria-disabled:opacity-50"
                    disabled={index === ids.length - 1}
                    focusableWhenDisabled
                    onClick={() => onChange(swapped(ids, index, 1))}
                    size="icon-sm"
                    type="button"
                    variant="ghost"
                  >
                    <ArrowDownIcon />
                  </Button>
                </span>
              ) : null}
            </div>
          );
        })}
      </div>
      {ordered ? (
        <FieldDescription>{m.stores_order_note()}</FieldDescription>
      ) : null}
      <p className="text-warning text-sm empty:hidden" role="status">
        {empty
          ? m.stores_locations_empty({
              count: chosen.length,
              names: formatList(chosen.map(({ name }) => name)),
            })
          : null}
      </p>
      <FieldError errors={errors} />
    </Field>
  );
}
