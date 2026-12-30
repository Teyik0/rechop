import type * as OrganizationModel from "@rechop/server/modules/organizations/model";
import { FieldLegend, FieldSet } from "@rechop/ui/components/field";

import { m } from "../../../../../../paraglide/messages";
import { ROLES } from "../constants";

export function RoleField({
  onChange,
  value: selected,
}: {
  onChange: (role: OrganizationModel.memberRole) => void;
  value: OrganizationModel.memberRole;
}) {
  return (
    <FieldSet className="gap-2">
      <FieldLegend variant="label">{m.team_role()}</FieldLegend>
      {ROLES.map(({ description, label, value }) => (
        <label
          className="has-checked:border-primary has-checked:bg-primary/5 has-focus-visible:ring-ring/50 flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 text-sm has-focus-visible:ring-3"
          htmlFor={`role-${value}`}
          key={value}
        >
          <input
            checked={selected === value}
            className="accent-primary mt-0.5 outline-none"
            id={`role-${value}`}
            name="role"
            onChange={() => onChange(value)}
            type="radio"
            value={value}
          />
          <span className="grid gap-0.5">
            <span className="font-medium">{label()}</span>
            <span className="text-muted-foreground text-xs text-pretty">
              {description()}
            </span>
          </span>
        </label>
      ))}
    </FieldSet>
  );
}
