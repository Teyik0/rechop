import {
  PAID_PLANS,
  PLANS,
} from "@rechop/server/modules/subscriptions/constants";
import type * as SubscriptionModel from "@rechop/server/modules/subscriptions/model";
import { Badge } from "@rechop/ui/components/badge";
import { Button } from "@rechop/ui/components/button";
import { Link } from "@teyik0/furin/link";
import { ExternalLinkIcon } from "lucide-react";
import { useTransition } from "react";

import { SettingsCard } from "../../../../components/settings-card";
import { toastProblem } from "../../../../components/toaster";
import { api } from "../../../../lib/api";
import {
  formatCount,
  formatDate,
  formatPercent,
  formatUsed,
  formatWholePrice,
  label,
} from "../../../../lib/format";

const feeOf = (plan: SubscriptionModel.plan) => PLANS[plan].feeBps / 10_000;

const feeText = (plan: SubscriptionModel.plan) =>
  feeOf(plan) === 0
    ? "Rechop takes nothing on your orders"
    : `Rechop takes ${formatPercent(feeOf(plan))} of each paid order`;

const included = (plan: SubscriptionModel.paidPlan) => {
  const { messages, products, stores } = PLANS[plan];
  return [
    stores === 1 ? "1 store" : `Up to ${stores} stores`,
    products === null ? "Products without a limit" : `${products} products`,
    `${messages} assistant messages a day`,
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
    `Costs less than Free from about ${formatWholePrice(worthFrom("PRO", "FREE"), "EUR")} of sales a month.`,
  MAX: () =>
    `Costs less than Pro from about ${formatWholePrice(worthFrom("MAX", "PRO"), "EUR")} of sales a month.`,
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
                a month, excl. tax
              </span>
            </p>
          </div>
          <div className="grid gap-1">
            <p>{feeText(plan)}.</p>
            {included(plan).map((line) => (
              <p key={line}>{line}.</p>
            ))}
            <p className="text-muted-foreground text-xs text-pretty">
              {WORTH[plan]()}
            </p>
          </div>
          {canPay ? (
            <StripeButton
              body={{ plan }}
            >{`Choose ${label(plan)}`}</StripeButton>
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
    { label: "Stores", ...stores },
    { label: "Products", ...products },
    { label: "Assistant messages, 24 hours", ...messages },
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
                {max === null ? "· no limit" : `of ${formatCount(max)}`}
              </span>
            </dd>
          </div>
        ))}
      </dl>
      {over ? (
        <p className="text-pretty">
          You have more than your plan includes. Everything stays and keeps
          selling, but you cannot add more.
        </p>
      ) : null}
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
    return `The last payment failed. Change your card on Stripe: it tries again for two weeks, then ${label(plan)} ends and you are back on Free.`;
  }
  if (cancelsAt) {
    return `${label(plan)} is cancelled. You keep it until ${formatDate(cancelsAt)}, then you are back on Free.`;
  }
  if (nextPlan && periodEnd) {
    return `You keep ${label(plan)} until ${formatDate(periodEnd)}, then you move to ${label(nextPlan)}.`;
  }
  return periodEnd
    ? `Renews on ${formatDate(periodEnd)}. What you pay and your invoices are on Stripe.`
    : null;
}

function badgeOf({ cancelsAt, status }: SubscriptionModel.subscription) {
  if (status === "PAST_DUE") {
    return { variant: "destructive", note: " · Payment failed" } as const;
  }
  if (cancelsAt) {
    return { variant: "secondary", note: " · Cancelled" } as const;
  }
  return {
    variant: status === "ACTIVE" ? "default" : "outline",
    note: "",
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
      <p className="text-muted-foreground text-xs">
        Only owners change the plan.
      </p>
    );
  }
  return hasSeller ? null : (
    <p className="text-muted-foreground text-xs">
      Your invoices name your business:{" "}
      <Link
        className="text-foreground underline underline-offset-4"
        to="/settings/legal"
      >
        fill it in on Legal
      </Link>{" "}
      to choose a plan.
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
      action={
        <Badge variant={badge.variant}>
          {label(plan)}
          {badge.note}
        </Badge>
      }
      description={`${feeText(plan)}, on every store you have. Stripe takes its own fees.`}
      title="Plan"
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
            {paid ? "Manage Plan and Invoices" : "Past Invoices"}
          </StripeButton>
        ) : null}
      </div>
    </SettingsCard>
  );
}
