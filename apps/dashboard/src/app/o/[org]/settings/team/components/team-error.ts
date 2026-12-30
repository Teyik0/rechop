import { toast } from "sonner";

import { REFUSALS } from "../../../../../../lib/refusals";
import { m } from "../../../../../../paraglide/messages";

export const teamError = ({
  code = "",
  message,
  status,
}: {
  code?: string;
  message?: string;
  status: number;
}) =>
  REFUSALS[code]?.({}) ??
  (status < 500 && message ? message : m.team_changed());

export const toastTeamError = (error: Parameters<typeof teamError>[0]) =>
  toast.error(teamError(error));
