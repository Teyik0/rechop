import { PLANS } from "@rechop/server/modules/subscriptions/constants";
import type * as SubscriptionModel from "@rechop/server/modules/subscriptions/model";
import { Button } from "@rechop/ui/components/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@rechop/ui/components/empty";
import { cn } from "@rechop/ui/lib/utils";
import { Link } from "@teyik0/furin/link";
import type { ReactNode } from "react";

import { formatCount } from "../lib/format";
import { m } from "../paraglide/messages";

const PLAN_NAMES = {
  FREE: m.common_plan_free,
  PRO: m.common_plan_pro,
  MAX: m.common_plan_max,
} satisfies Record<SubscriptionModel.plan, () => string>;

const OWNED = {
  stores: {
    className: "mx-auto w-full max-w-3xl",
    full: m.common_plan_stores_full,
    more: () => m.common_plan_stores_more({ limit: PLANS.MAX.stores }),
    used: m.common_plan_stores_used,
  },
  products: {
    className: "",
    full: m.common_plan_products_full,
    more: m.common_plan_products_more,
    used: m.common_plan_products_used,
  },
} as const;

export function PlanLimit({
  children,
  of,
  subscription: { plan, usage },
}: {
  children: ReactNode;
  of: keyof typeof OWNED;
  subscription: SubscriptionModel.subscription;
}) {
  const { max, used } = usage[of];
  const owned = OWNED[of];
  if (max === null) {
    return children;
  }
  const included = {
    count: max,
    limit: formatCount(max),
    plan: PLAN_NAMES[plan](),
  };
  const canGrow = plan !== "MAX";
  if (used < max) {
    return (
      <>
        <p
          className={cn(
            "text-muted-foreground text-xs tabular-nums",
            owned.className,
          )}
        >
          {owned.used({ ...included, used: formatCount(used) })}{" "}
          {canGrow ? (
            <Link
              className="text-foreground underline underline-offset-4"
              to="/settings"
            >
              {m.common_plans()}
            </Link>
          ) : null}
        </p>
        {children}
      </>
    );
  }
  return (
    <Empty className="flex-none border">
      <EmptyHeader>
        <EmptyTitle>{owned.full(included)}</EmptyTitle>
        <EmptyDescription>
          {m.common_plan_kept()}
          {canGrow ? ` ${owned.more()}` : null}
        </EmptyDescription>
      </EmptyHeader>
      {canGrow ? (
        <EmptyContent>
          <Button nativeButton={false} render={<Link to="/settings" />}>
            {m.common_plans()}
          </Button>
        </EmptyContent>
      ) : null}
    </Empty>
  );
}
