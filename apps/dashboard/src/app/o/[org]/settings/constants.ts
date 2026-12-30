import type * as PaymentModel from "@rechop/server/modules/payments/model";

import { m } from "../../../../paraglide/messages";

export const ACCOUNT_STATUS: Record<
  PaymentModel.status,
  {
    action?: () => string;
    detail: () => string;
    label: () => string;
    tone: "default" | "secondary" | "destructive" | "outline";
  }
> = {
  ACTION_REQUIRED: {
    label: m.settings_stripe_action_required,
    detail: m.settings_stripe_action_required_detail,
    action: m.settings_stripe_continue,
    tone: "destructive",
  },
  PENDING: {
    label: m.settings_stripe_pending,
    detail: m.settings_stripe_pending_detail,
    action: m.settings_stripe_continue,
    tone: "secondary",
  },
  ACTIVE: {
    label: m.settings_stripe_active,
    detail: m.settings_stripe_active_detail,
    action: m.settings_stripe_manage,
    tone: "default",
  },
  REJECTED: {
    label: m.settings_stripe_rejected,
    detail: m.settings_stripe_rejected_detail,
    tone: "destructive",
  },
  DISCONNECTED: {
    label: m.settings_stripe_disconnected,
    detail: m.settings_stripe_disconnected_detail,
    tone: "destructive",
  },
};
