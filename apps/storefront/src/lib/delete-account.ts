import { m } from "../paraglide/messages";

const REFUSALS: Record<string, () => string> = {
  ACCOUNT_IN_TEAM: m.account_delete_in_team,
  INVALID_TOKEN: m.account_delete_invalid_token,
  ORDER_AWAITING_PAYMENT: m.account_delete_order_pending,
};

export const deletionFailure = ({
  code,
  message,
}: {
  code?: string;
  message?: string;
}) => REFUSALS[code ?? ""]?.() ?? message ?? m.account_action_failed();
