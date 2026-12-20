import type { country } from "@rechop/server/modules/stores/model";
import { useLocale } from "@teyik0/furin";
import type { ComponentProps } from "react";

import { countryName } from "../lib/format";

export function CountrySelect({
  countries,
  onCountry,
  ...props
}: Omit<ComponentProps<"select">, "children" | "onChange"> & {
  countries: country[];
  onCountry: (country: country) => void;
}) {
  const locale = useLocale();
  return (
    <select
      onChange={(event) => {
        const picked = countries.find((code) => code === event.target.value);
        if (picked) {
          onCountry(picked);
        }
      }}
      {...props}
    >
      {props.value ? null : (
        <option disabled value="">
          —
        </option>
      )}
      {countries
        .map((code) => ({ code, name: countryName(code) }))
        .toSorted((a, b) => a.name.localeCompare(b.name, locale))
        .map(({ code, name }) => (
          <option key={code} value={code}>
            {name}
          </option>
        ))}
    </select>
  );
}
