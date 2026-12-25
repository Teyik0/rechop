import { SETUP_STEPS } from "@rechop/server/modules/platform/constants";
import type * as PlatformModel from "@rechop/server/modules/platform/model";
import { Badge } from "@rechop/ui/components/badge";

import { STATES } from "../constants";

export const StateBadge = ({
  state,
}: {
  state: PlatformModel.merchantState;
}) => <Badge className={STATES[state].className}>{STATES[state].label}</Badge>;

export const SetupBar = ({
  className = "",
  missing,
}: {
  className?: string;
  missing: PlatformModel.setupStep[];
}) => (
  <span aria-hidden="true" className={`flex gap-0.75 ${className}`}>
    {SETUP_STEPS.map((step) => (
      <span
        className={`h-1.25 w-3.5 rounded-full ${missing.includes(step) ? "bg-border" : "bg-primary"}`}
        key={step}
      />
    ))}
  </span>
);
