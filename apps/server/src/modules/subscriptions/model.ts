import type { UnwrapSchema } from "elysia";

import { SKIP_MAX } from "../constants";
import { t } from "../shared";
import {
  PAID_PLANS,
  PLAN_NAMES,
  PLANS,
  SUBSCRIPTION_STATUSES,
} from "./constants";

const terms = PLAN_NAMES.map(
  (name) =>
    `${name}: ${PLANS[name].monthly / 100} € a month excluding tax, ${PLANS[name].feeBps / 100}% of each paid order, stores: ${PLANS[name].stores}, products: ${PLANS[name].products ?? "no limit"}, messages to the assistant a day: ${PLANS[name].messages}.`,
).join(" ");

export const plan = t.UnionEnum(PLAN_NAMES, { description: terms });
export type plan = UnwrapSchema<typeof plan>;

export const paidPlan = t.UnionEnum(PAID_PLANS, { description: terms });
export type paidPlan = UnwrapSchema<typeof paidPlan>;

export const status = t.UnionEnum(SUBSCRIPTION_STATUSES, {
  description:
    "ACTIVE: the plan is paid. PAST_DUE: the last payment failed and Stripe tries again for two weeks, the plan still applies. INACTIVE: nothing to pay, the merchant is on FREE.",
});
export type status = UnwrapSchema<typeof status>;

const used = t.Integer({ minimum: 0 });

const limit = t.Integer({ minimum: 1 });

export const usage = t.ObjectClosed(
  {
    stores: t.ObjectClosed({ used, max: limit }),
    products: t.ObjectClosed({
      used: t.Integer({
        minimum: 0,
        description: `Every product, whatever its status, packs included, counted up to ${SKIP_MAX}.`,
      }),
      max: t.Nullable(limit, { description: "null: no limit." }),
    }),
    messages: t.ObjectClosed({ used, max: limit }),
  },
  {
    description:
      "What the merchant uses of what its plan includes. used can be above max after a change to a cheaper plan: everything stays and keeps selling, and only adding is refused. messages: to the assistant of the dashboard, by the whole team, over 24 hours.",
  },
);
export type usage = UnwrapSchema<typeof usage>;

export const subscription = t.ObjectClosed({
  plan,
  status,
  periodEnd: t.Nullable(
    t.Date({ description: "When the month already paid ends." }),
  ),
  cancelsAt: t.Nullable(
    t.Date({
      description: "Set once cancelled: when the merchant goes back to FREE.",
    }),
  ),
  nextPlan: t.Nullable(
    t.UnionEnum(PLAN_NAMES, {
      description:
        "Set once the merchant chose a cheaper paid plan, which starts at periodEnd.",
    }),
  ),
  billed: t.Boolean({
    description:
      "The merchant took a paid plan once, so it has invoices on Stripe.",
  }),
  usage,
});
export type subscription = UnwrapSchema<typeof subscription>;

export const getQuery = t.ObjectClosed({
  refresh: t.Optional(
    t.Boolean({
      description:
        "Read the subscription again from Stripe first, instead of the state its last event left.",
    }),
  ),
});
export type getQuery = UnwrapSchema<typeof getQuery>;

export const linkBody = t.ObjectClosed({
  plan: t.Optional(paidPlan),
});
export type linkBody = UnwrapSchema<typeof linkBody>;
