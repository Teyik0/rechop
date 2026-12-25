import { APPLICATION_FEE_BPS } from "@rechop/server/modules/orders/constants";
import type * as PaymentModel from "@rechop/server/modules/payments/model";

export const FEE_PERCENT = `${APPLICATION_FEE_BPS / 100}%`;

export const ACCOUNT_STATUS: Record<
  PaymentModel.status,
  {
    action?: string;
    detail: string;
    label: string;
    tone: "default" | "secondary" | "destructive" | "outline";
  }
> = {
  ACTION_REQUIRED: {
    label: "Information needed",
    detail:
      "Stripe needs more about your business before your stores can take payments.",
    action: "Continue on Stripe",
    tone: "destructive",
  },
  PENDING: {
    label: "Being checked",
    detail:
      "Stripe is checking what you sent. Your stores take payments once it is done, usually within minutes.",
    action: "Continue on Stripe",
    tone: "secondary",
  },
  ACTIVE: {
    label: "Active",
    detail:
      "Your stores take card payments. Payouts, disputes and receipts are on your Stripe Dashboard.",
    action: "Manage on Stripe",
    tone: "default",
  },
  REJECTED: {
    label: "Rejected",
    detail:
      "Stripe refused this account: your stores cannot take payments. Read the email Stripe sent first, since some refusals can be fixed there. Otherwise, an owner can open another account to sell again. Past orders stay on this one, refunds included.",
    tone: "destructive",
  },
  DISCONNECTED: {
    label: "Disconnected",
    detail:
      "This Stripe account no longer gives Rechop access: your stores cannot take payments. An owner can open another account to sell again. Past orders stay on this one: refund them from its Stripe Dashboard, or through Stripe support if you closed it.",
    tone: "destructive",
  },
};
