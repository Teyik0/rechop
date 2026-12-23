import type * as LocationModel from "@rechop/server/modules/locations/model";
import { Checkbox } from "@rechop/ui/components/checkbox";
import { Field, FieldError, FieldLabel } from "@rechop/ui/components/field";
import type { ReactNode } from "react";

export function SoldLocationsField({
  errors,
  label,
  locations,
  onChange,
  sold,
}: {
  errors: ({ message?: string } | undefined)[];
  label: ReactNode;
  locations: LocationModel.locationResult[];
  onChange: (sold: string[]) => void;
  sold: string[];
}) {
  return (
    <Field data-invalid={errors.length > 0}>
      <FieldLabel>{label}</FieldLabel>
      <div className="-m-1 grid max-h-64 gap-2 overflow-y-auto p-1">
        {locations.map(({ id, name }) => (
          <label className="flex items-center gap-2 text-sm" key={id}>
            <Checkbox
              checked={sold.includes(id)}
              name="locations"
              onCheckedChange={(checked) =>
                onChange(
                  checked
                    ? [...sold, id]
                    : sold.filter((other) => other !== id),
                )
              }
            />
            <span className="truncate">{name}</span>
          </label>
        ))}
      </div>
      <FieldError errors={errors} />
    </Field>
  );
}
