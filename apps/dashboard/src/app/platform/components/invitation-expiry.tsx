import type * as OrganizationModel from "@rechop/server/modules/organizations/model";

import { formatDate } from "../../../lib/format";
import { roleLabel } from "../../o/[org]/settings/team/constants";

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
