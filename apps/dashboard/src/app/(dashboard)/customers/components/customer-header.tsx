import type * as CustomerModel from "@rechop/server/modules/customers/model";
import { CalendarIcon, CopyIcon, MailIcon } from "lucide-react";
import { toast } from "sonner";

import { UserAvatar } from "../../../../components/user-avatar";
import { customerName, formatDate } from "../../../../lib/format";
import { m } from "../../../../paraglide/messages";

const copy = async (text: string) => {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(m.common_copied());
  } catch {
    toast.error(m.common_copy_failed());
  }
};

export function CustomerHeader({
  customer,
}: {
  customer: CustomerModel.customerResult;
}) {
  return (
    <div className="flex flex-wrap items-center gap-4">
      <UserAvatar className="size-14 text-lg" user={customer} />
      <div className="min-w-0">
        <h1 className="text-xl font-semibold tracking-tight">
          {customerName(customer)}
        </h1>
        <div className="text-muted-foreground mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
          {customer.email ? (
            <button
              aria-label={m.common_copy({ value: customer.email })}
              className="hover:text-foreground inline-flex items-center gap-1.5"
              onClick={() => copy(customer.email ?? "")}
              type="button"
            >
              <MailIcon className="size-3.5" />
              {customer.email}
              <CopyIcon className="size-3" />
            </button>
          ) : (
            <span>{m.customers_account_deleted()}</span>
          )}
          <span className="inline-flex items-center gap-1.5">
            <CalendarIcon className="size-3.5" />
            {m.customers_since_date({ date: formatDate(customer.createdAt) })}
          </span>
        </div>
      </div>
    </div>
  );
}
