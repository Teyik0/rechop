import { Button } from "@rechop/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
  MENU_ITEM,
} from "@rechop/ui/components/dropdown-menu";
import {
  Field,
  FieldDescription,
  FieldLabel,
} from "@rechop/ui/components/field";
import { useQuery } from "@teyik0/furin/client";
import { ChevronDownIcon } from "lucide-react";
import { useEffect, useId } from "react";

import { api } from "../../../../../lib/api";

export function StockLocationField({
  description,
  disabled,
  label,
  onChange,
  value,
}: {
  description?: string;
  disabled?: boolean;
  label: string;
  onChange: (locationId: string) => void;
  value: string | undefined;
}) {
  const id = useId();
  const { data: locations = [] } = useQuery(api.locations.get.live());
  const [first] = locations;
  const gone =
    value !== undefined &&
    first !== undefined &&
    !locations.some((location) => location.id === value);
  const replacement = gone ? first.id : undefined;
  useEffect(() => {
    if (replacement) {
      onChange(replacement);
    }
  }, [onChange, replacement]);
  if (!first || locations.length < 2) {
    return null;
  }
  const picked = locations.find((location) => location.id === value) ?? first;
  return (
    <Field>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              className="w-full justify-between font-normal"
              disabled={disabled}
              id={id}
              type="button"
              variant="outline"
            />
          }
        >
          <span className="truncate">{picked.name}</span>
          <ChevronDownIcon className="text-muted-foreground" />
        </DropdownMenuTrigger>
        <DropdownMenuContent className="max-h-80">
          <DropdownMenuRadioGroup
            onValueChange={(next: string) => onChange(next)}
            value={picked.id}
          >
            {locations.map((location) => (
              <DropdownMenuRadioItem
                className={MENU_ITEM}
                key={location.id}
                value={location.id}
              >
                {location.name}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      {description ? <FieldDescription>{description}</FieldDescription> : null}
    </Field>
  );
}
