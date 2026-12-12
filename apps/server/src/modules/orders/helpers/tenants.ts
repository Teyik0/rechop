import { SNAPSHOT, withTenant } from "@rechop/server/lib/db";

import { find } from "./queries";

export const findOwnOrder = (
  organizationId: string,
  where: Parameters<typeof find>[0],
) => withTenant(organizationId, async (tx) => await find(where, tx), SNAPSHOT);
