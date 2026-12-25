import type * as OrganizationModel from "@rechop/server/modules/organizations/model";

import { roleLabel } from "../../(dashboard)/settings/team/constants";
import { formatDate } from "../../../lib/format";

export const InvitationExpiry = ({
  expiresAt,
  role,
}: Pick<OrganizationModel.teamInvitation, "expiresAt" | "role">) => (
  <span className="text-muted-foreground text-xs" suppressHydrationWarning>
    Invited as {roleLabel(role)} ·{" "}
    {new Date(expiresAt) <= new Date() ? "Expired" : "Expires"}{" "}
    {formatDate(expiresAt)}
  </span>
);
