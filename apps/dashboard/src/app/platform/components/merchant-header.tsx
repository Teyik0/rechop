import type * as PlatformModel from "@rechop/server/modules/platform/model";
import { Button } from "@rechop/ui/components/button";
import { ClockIcon, ExternalLinkIcon, MailIcon } from "lucide-react";

import { UserAvatar } from "../../../components/user-avatar";
import { formatDate } from "../../../lib/format";
import { StateBadge } from "./merchant-state";

export function MerchantHeader({
  merchant: { createdAt, id, name, owner, state },
  stripeUrl,
}: {
  merchant: PlatformModel.merchant;
  stripeUrl: string | null;
}) {
  return (
    <div className="flex flex-wrap items-center gap-4">
      <UserAvatar
        className="size-12 text-lg"
        user={{ id, name, email: null, image: null }}
      />
      <div className="min-w-0 flex-1 basis-60">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <h1 className="text-2xl font-semibold tracking-tight">{name}</h1>
          <StateBadge state={state} />
        </div>
        <p className="text-muted-foreground text-sm break-words">
          {owner?.email ?? "No owner"} · Joined {formatDate(createdAt)}
        </p>
      </div>
      {stripeUrl ? (
        <Button
          nativeButton={false}
          render={
            <a href={stripeUrl} rel="noopener noreferrer" target="_blank">
              <ExternalLinkIcon data-icon="inline-start" />
              Open in Stripe
            </a>
          }
          variant="outline"
        />
      ) : null}
    </div>
  );
}

export function StripeNotice({
  merchant: { name, owner, payment },
}: {
  merchant: PlatformModel.merchant;
}) {
  if (!(payment?.dueBy || payment?.status === "ACTION_REQUIRED")) {
    return null;
  }
  return (
    <div className="bg-primary/10 flex flex-wrap items-center gap-3.5 rounded-xl px-4 py-3.5">
      <ClockIcon aria-hidden="true" className="size-5 shrink-0" />
      <div className="flex-1 basis-56 text-sm">
        <p className="font-semibold">
          Stripe needs more information
          {payment.dueBy ? ` by ${formatDate(payment.dueBy)}` : ""}.
        </p>
        <p className="text-pretty">
          {payment.status === "ACTIVE"
            ? `${name} stops taking payments if its owner does not send it in time.`
            : `${name} cannot take payments until its owner sends it.`}
        </p>
      </div>
      {owner ? (
        <Button
          nativeButton={false}
          render={
            <a href={`mailto:${owner.email}`}>
              <MailIcon data-icon="inline-start" />
              Email the Owner
            </a>
          }
          variant="outline"
        />
      ) : null}
    </div>
  );
}
