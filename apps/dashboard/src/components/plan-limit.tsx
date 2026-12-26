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

import { formatCount, label } from "../lib/format";

const OWNED = {
  stores: {
    noun: (count: number) => (count === 1 ? "store" : "stores"),
    more: `Max includes up to ${PLANS.MAX.stores}, all on the same stock.`,
    usage: "mx-auto w-full max-w-3xl",
  },
  products: {
    noun: (count: number) => (count === 1 ? "product" : "products"),
    more: "Pro and Max have no limit. Packs, drafts and archived products count too, so deleting one makes room.",
    usage: "",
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
  const { more, noun, usage: placed } = OWNED[of];
  if (max === null) {
    return children;
  }
  const canGrow = plan !== "MAX";
  if (used < max) {
    return (
      <>
        <p className={cn("text-muted-foreground text-xs tabular-nums", placed)}>
          {formatCount(used)} of {formatCount(max)} {noun(max)} on {label(plan)}
          .{" "}
          {canGrow ? (
            <Link
              className="text-foreground underline underline-offset-4"
              to="/settings"
            >
              See Plans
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
        <EmptyTitle>
          {label(plan)} includes {formatCount(max)} {noun(max)}
        </EmptyTitle>
        <EmptyDescription>
          What you already have keeps selling.{canGrow ? ` ${more}` : null}
        </EmptyDescription>
      </EmptyHeader>
      {canGrow ? (
        <EmptyContent>
          <Button nativeButton={false} render={<Link to="/settings" />}>
            See Plans
          </Button>
        </EmptyContent>
      ) : null}
    </Empty>
  );
}
