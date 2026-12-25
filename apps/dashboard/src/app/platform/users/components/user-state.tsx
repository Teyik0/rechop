import type * as PlatformModel from "@rechop/server/modules/platform/model";
import { Badge } from "@rechop/ui/components/badge";

import { USER_STATES } from "../constants";

export function UserStateBadge({ user }: { user: PlatformModel.user }) {
  const state = USER_STATES.find(({ matches }) => matches(user));
  return <Badge className={state?.className}>{state?.label}</Badge>;
}
