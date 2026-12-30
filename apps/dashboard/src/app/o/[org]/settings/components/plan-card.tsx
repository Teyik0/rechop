import { ParaglideMessage } from "@inlang/paraglide-js-react";
import {
  PAID_PLANS,
  PLANS,
} from "@rechop/server/modules/subscriptions/constants";
import type * as SubscriptionModel from "@rechop/server/modules/subscriptions/model";
import { Badge } from "@rechop/ui/components/badge";
import { Button } from "@rechop/ui/components/button";
import { ExternalLinkIcon } from "lucide-react";
import { useTransition } from "react";

import { Link } from "../../../../../components/link";
import { SettingsCard } from "../../../../../components/settings-card";
import { toastProblem } from "../../../../../components/toaster";
import { api } from "../../../../../lib/api";
import {
  formatCount,
  formatDate,
  formatPercent,
  formatUsed,
  formatWholePrice,
  label,
  plural,
} from "../../../../../lib/format";
import { m } from "../../../../../paraglide/messages";

const feeOf = (plan: SubscriptionModel.plan) => PLANS[plan].feeBps / 10_000;

const feeText = (plan: SubscriptionModel.plan) =>
  feeOf(plan) === 0
    ? m.settings_plan_no_fee()
    : m.settings_plan_fee({ fee: formatPercent(feeOf(plan)) });

const included = (plan: SubscriptionModel.paidPlan) => {
  const { messages, products, stores } = PLANS[plan];
  return [
    m.settings_plan_stores(plural(stores)),
    products === null
      ? m.settings_plan_products_all()
      : m.settings_plan_products(plural(products)),
    m.settings_plan_messages({ shown: formatCount(messages) }),
  ];
};

const worthFrom = (
  plan: SubscriptionModel.paidPlan,
  before: SubscriptionModel.plan,
) =>
  Math.ceil(
    (PLANS[plan].monthly - PLANS[before].monthly) /
      (feeOf(before) - feeOf(plan)) /
      10_000,
  ) * 10_000;

const WORTH = {
  PRO: () =>
    m.settings_plan_worth_free({
      sales: formatWholePrice(worthFrom("PRO", "FREE"), "EUR"),
    }),
  MAX: () =>
    m.settings_plan_worth_pro({
      sales: formatWholePrice(worthFrom("MAX", "PRO"), "EUR"),
    }),
} satisfies Record<SubscriptionModel.paidPlan, () => string>;

async function openStripe(body: SubscriptionModel.linkBody) {
  const { data, error } = await api.subscription.link.post(body);
  if (error) {
    toastProblem(error.value);
    return;
  }
  window.location.assign(data.url);
}

function StripeButton({
  body,
  children,
  variant,
}: {
  body: SubscriptionModel.linkBody;
  children: string;
  variant?: "outline";
}) {
  const [pending, startTransition] = useTransition();
  return (
    <Button
      className="justify-self-start"
      disabled={pending}
      onClick={() => startTransition(() => openStripe(body))}
      variant={variant}
    >
      {children}
      <ExternalLinkIcon aria-hidden="true" />
    </Button>
  );
}

function PaidPlans({ canPay }: { canPay: boolean }) {
  return (
    <ul className="grid gap-3 sm:grid-cols-2">
      {PAID_PLANS.map((plan) => (
        <li
          className="grid content-start gap-3 rounded-lg border p-4"
          key={plan}
        >
          <div className="grid gap-0.5">
            <h3 className="font-semibold">{label(plan)}</h3>
            <p>
              <span className="text-xl font-semibold tabular-nums">
                {formatWholePrice(PLANS[plan].monthly, "EUR")}
              </span>{" "}
              <span className="text-muted-foreground text-xs">
                {m.settings_plan_monthly()}
              </span>
            </p>
          </div>
          <div className="grid gap-1">
            <p>{`${feeText(plan)}.`}</p>
            {included(plan).map((line) => (
              <p key={line}>{`${line}.`}</p>
            ))}
            <p className="text-muted-foreground text-xs text-pretty">
              {WORTH[plan]()}
            </p>
          </div>
          {canPay ? (
            <StripeButton body={{ plan }}>
              {m.settings_plan_choose({ plan: label(plan) })}
            </StripeButton>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

function Usage({
  usage: { messages, products, stores },
}: Pick<SubscriptionModel.subscription, "usage">) {
  const items = [
    { label: m.settings_plan_stores_used(), ...stores },
    { label: m.settings_plan_products_used(), ...products },
    { label: m.settings_plan_messages_used(), ...messages },
  ];
  const over =
    stores.used > stores.max ||
    (products.max !== null && products.used > products.max);
  return (
    <div className="grid gap-3">
      <dl className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3">
        {items.map(({ label: term, max, used }) => (
          <div className="grid content-start gap-0.5" key={term}>
            <dt className="text-muted-foreground text-xs">{term}</dt>
            <dd className="font-semibold tabular-nums">
              {formatUsed(used)}{" "}
              <span className="text-muted-foreground font-normal">
                {max === null
                  ? m.settings_plan_no_limit()
                  : m.settings_plan_of({ max: formatCount(max) })}
              </span>
            </dd>
          </div>
        ))}
      </dl>
      {over ? <p className="text-pretty">{m.settings_plan_over()}</p> : null}
    </div>
  );
}

function statusOf({
  cancelsAt,
  nextPlan,
  periodEnd,
  plan,
  status,
}: SubscriptionModel.subscription) {
  if (status === "PAST_DUE") {
    return m.settings_plan_past_due({ plan: label(plan) });
  }
  if (cancelsAt) {
    return m.settings_plan_cancelled({
      date: formatDate(cancelsAt),
      plan: label(plan),
    });
  }
  if (nextPlan && periodEnd) {
    return m.settings_plan_next({
      date: formatDate(periodEnd),
      next: label(nextPlan),
      plan: label(plan),
    });
  }
  return periodEnd
    ? m.settings_plan_renews({ date: formatDate(periodEnd) })
    : null;
}

function badgeOf({ cancelsAt, plan, status }: SubscriptionModel.subscription) {
  const name = plan === "FREE" ? m.settings_plan_free_badge() : label(plan);
  if (status === "PAST_DUE") {
    return {
      variant: "destructive",
      text: m.settings_plan_failed_badge({ plan: name }),
    } as const;
  }
  if (cancelsAt) {
    return {
      variant: "secondary",
      text: m.settings_plan_cancelled_badge({ plan: name }),
    } as const;
  }
  return {
    variant: status === "ACTIVE" ? "default" : "outline",
    text: name,
  } as const;
}

function OwnerNote({
  canManage,
  hasSeller,
}: {
  canManage: boolean;
  hasSeller: boolean;
}) {
  if (!canManage) {
    return (
      <p className="text-muted-foreground text-xs">{m.settings_plan_owner()}</p>
    );
  }
  return hasSeller ? null : (
    <p className="text-muted-foreground text-xs">
      <ParaglideMessage
        markup={{
          link: ({ children }) => (
            <Link
              className="text-foreground underline underline-offset-4"
              to="/settings/legal"
            >
              {children}
            </Link>
          ),
        }}
        message={m.settings_plan_seller}
      />
    </p>
  );
}

export function PlanCard({
  canManage,
  hasSeller,
  subscription,
}: {
  canManage: boolean;
  hasSeller: boolean;
  subscription: SubscriptionModel.subscription;
}) {
  const { billed, plan, status } = subscription;
  const badge = badgeOf(subscription);
  const paid = status !== "INACTIVE";

  return (
    <SettingsCard
      action={<Badge variant={badge.variant}>{badge.text}</Badge>}
      description={m.settings_plan_note({ fee: feeText(plan) })}
      title={m.settings_plan()}
    >
      <div className="grid gap-4 border-t px-4 py-4 text-sm">
        <Usage usage={subscription.usage} />
        {paid ? (
          <p className="text-pretty">{statusOf(subscription)}</p>
        ) : (
          <PaidPlans canPay={canManage && hasSeller} />
        )}
        <OwnerNote canManage={canManage} hasSeller={hasSeller} />
        {canManage && billed ? (
          <StripeButton body={{}} variant="outline">
            {paid ? m.settings_plan_manage() : m.settings_plan_invoices()}
          </StripeButton>
        ) : null}
      </div>
    </SettingsCard>
  );
}
