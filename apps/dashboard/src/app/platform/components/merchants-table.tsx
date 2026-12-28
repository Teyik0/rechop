import type * as PlatformModel from "@rechop/server/modules/platform/model";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@rechop/ui/components/empty";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@rechop/ui/components/table";
import { Link } from "@teyik0/furin/link";

import { ROW_LINK } from "../../../components/row-link";
import { UserAvatar } from "../../../components/user-avatar";
import {
  formatAgo,
  formatCount,
  formatDate,
  formatPrice,
  formatUsed,
  label,
} from "../../../lib/format";
import { STEPS } from "../constants";
import { SetupBar, StateBadge } from "./merchant-state";

const Muted = () => <span className="text-muted-foreground">—</span>;

const nextStep = ([step]: PlatformModel.setupStep[]) =>
  step ? STEPS[step].title : "All done";

export function Money({
  of,
  sales,
}: {
  of: "amount" | "fees";
  sales: PlatformModel.sales;
}) {
  return sales.length ? (
    sales.map(({ currency, ...sale }, i) => (
      <span
        className={`block ${i ? "text-muted-foreground" : ""}`}
        key={currency}
      >
        {formatPrice(sale[of], currency)}
      </span>
    ))
  ) : (
    <Muted />
  );
}

export function MerchantsTable({
  merchants,
}: {
  merchants: PlatformModel.merchant[];
}) {
  if (merchants.length === 0) {
    return (
      <Empty className="border">
        <EmptyHeader>
          <EmptyTitle>No merchants found</EmptyTitle>
          <EmptyDescription>
            Try another search, or clear the filters.
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }
  return (
    <div className="bg-card overflow-hidden rounded-xl border">
      <Table>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className="pl-4">Merchant</TableHead>
            <TableHead className="hidden sm:table-cell">State</TableHead>
            <TableHead className="hidden md:table-cell">Next Step</TableHead>
            <TableHead className="hidden sm:table-cell">Plan</TableHead>
            <TableHead className="pr-4 text-right md:pr-2">
              Sales<span className="hidden sm:inline">, 30 Days</span>
            </TableHead>
            <TableHead className="hidden text-right lg:table-cell">
              Rechop Fees
            </TableHead>
            <TableHead className="hidden pl-6 lg:table-cell">
              Last Sale
            </TableHead>
            <TableHead className="hidden pr-4 md:table-cell">Joined</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {merchants.map((merchant) => (
            <MerchantRow key={merchant.id} merchant={merchant} />
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

function MerchantRow({ merchant }: { merchant: PlatformModel.merchant }) {
  const {
    createdAt,
    customerAccounts,
    id,
    lastSaleAt,
    missing,
    name,
    owner,
    plan,
    products,
    sales,
    state,
  } = merchant;
  return (
    <TableRow className="hover:bg-primary/5 has-[a:focus-visible]:bg-primary/5 relative">
      <TableCell className="w-full max-w-0 min-w-44 py-2.5 pl-4 sm:min-w-56">
        <div className="flex items-center gap-3">
          <UserAvatar user={{ id, name, email: null, image: null }} />
          <div className="grid min-w-0">
            <Link
              className={`truncate font-medium ${ROW_LINK}`}
              params={{ id }}
              to="/platform/:id"
            >
              {name}
            </Link>
            <span className="text-muted-foreground hidden truncate text-xs md:block">
              {owner?.email ?? "No owner"}
            </span>
            <span className="text-muted-foreground truncate text-xs md:hidden">
              {missing.length ? `Next: ${nextStep(missing)}` : "All done"}
            </span>
          </div>
        </div>
      </TableCell>
      <TableCell className="hidden sm:table-cell">
        <StateBadge state={state} />
      </TableCell>
      <TableCell className="hidden md:table-cell">
        <SetupBar className="mb-1.5" missing={missing} />
        <span className={missing.length ? "" : "text-muted-foreground"}>
          {nextStep(missing)}
        </span>
      </TableCell>
      <TableCell className="hidden sm:table-cell">
        {label(plan)}
        <span className="text-muted-foreground block text-xs tabular-nums">
          {formatUsed(products)} {products === 1 ? "product" : "products"}
          {customerAccounts
            ? ` · ${formatCount(customerAccounts)} ${customerAccounts === 1 ? "account" : "accounts"}`
            : ""}
        </span>
      </TableCell>
      <TableCell className="pr-4 text-right tabular-nums md:pr-2">
        <Money of="amount" sales={sales} />
      </TableCell>
      <TableCell className="hidden text-right tabular-nums lg:table-cell">
        <Money of="fees" sales={sales} />
      </TableCell>
      <TableCell className="text-muted-foreground hidden pl-6 lg:table-cell">
        {lastSaleAt ? (
          <time
            dateTime={new Date(lastSaleAt).toISOString()}
            suppressHydrationWarning
          >
            {formatAgo(lastSaleAt)}
          </time>
        ) : (
          <Muted />
        )}
      </TableCell>
      <TableCell className="text-muted-foreground hidden pr-4 md:table-cell">
        <time dateTime={new Date(createdAt).toISOString()}>
          {formatDate(createdAt)}
        </time>
      </TableCell>
    </TableRow>
  );
}
