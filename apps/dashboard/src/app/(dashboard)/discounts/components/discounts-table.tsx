import * as DiscountModel from "@rechop/server/modules/discounts/model";
import { Button } from "@rechop/ui/components/button";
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
import {
  ToggleGroup,
  ToggleGroupItem,
} from "@rechop/ui/components/toggle-group";
import { useInfiniteQuery } from "@teyik0/furin/client";
import { Link, useNavigate, useRouter } from "@teyik0/furin/link";
import type { UnwrapSchema } from "elysia";
import { t } from "elysia";
import { PlusIcon } from "lucide-react";

import { SearchInput, useQueryState } from "../../../../components/filters";
import { LoadMore } from "../../../../components/load-more";
import { ROW_LINK } from "../../../../components/row-link";
import { Stats } from "../../../../components/stats";
import { api } from "../../../../lib/api";
import {
  formatAmounts,
  formatCount,
  formatList,
  formatPrice,
  formatShopDay,
} from "../../../../lib/format";
import { useLocales } from "../../../../lib/locales";
import { useStores } from "../../../../lib/stores";
import type { DraftAmount } from "./amounts";
import { minimumText, missingCurrencies } from "./amounts";

export const discountsQuery = t.Omit(DiscountModel.getQuery, ["skip", "take"], {
  additionalProperties: false,
});
export type DiscountsQuery = UnwrapSchema<typeof discountsQuery>;

export const PAGE_SIZE = 25;

export const pageQuery = (query: DiscountsQuery, index = 0) => ({
  ...query,
  skip: index * PAGE_SIZE,
  take: PAGE_SIZE,
});

type Discount = Pick<
  DiscountModel.discountRow,
  "startsAt" | "endsAt" | "state"
>;

export const valueText = ({
  kind,
  percent,
  amounts,
  minQuantity,
  getQuantity,
}: Pick<
  DiscountModel.discountRow,
  "kind" | "percent" | "minQuantity" | "getQuantity"
> & { amounts: DraftAmount[] }) => {
  const values = amounts.flatMap(({ currency, value }) =>
    value ? [formatPrice(value, currency)] : [],
  );
  switch (kind) {
    case "BUY_GET":
      return `${formatCount(minQuantity)} bought, ${formatCount(getQuantity ?? 1)} ${percent === 100 ? "free" : `at −${percent} %`}`;
    case "FREE_SHIPPING":
      return "Free shipping";
    case "FIXED_PRICE":
      return `${formatCount(minQuantity)} for ${values.join(" / ")}`;
    case "AMOUNT":
      return values.map((value) => `−${value}`).join(" / ");
    default:
      return `−${percent} %`;
  }
};

export function MissingCurrencies({
  discount,
}: {
  discount: Parameters<typeof missingCurrencies>[0];
}) {
  const missing = missingCurrencies(discount, useStores());
  return missing.length ? (
    <span className="text-warning text-xs font-normal">
      Not in {missing.join(", ")}
    </span>
  ) : null;
}

export const periodText = ({ startsAt, endsAt, state }: Discount) => {
  if (state === "scheduled") {
    return endsAt
      ? `${formatShopDay(startsAt)} → ${formatShopDay(endsAt)}`
      : `From ${formatShopDay(startsAt)}`;
  }
  return endsAt ? `Until ${formatShopDay(endsAt)}` : "No end";
};

export const STATES = {
  live: { label: "Live", dot: "bg-success" },
  scheduled: { label: "Scheduled", dot: "bg-primary" },
  ended: { label: "Ended", dot: "bg-muted-foreground" },
  used_up: { label: "Used up", dot: "bg-destructive" },
  disabled: { label: "Disabled", dot: "bg-muted-foreground/50" },
} as const satisfies Record<
  DiscountModel.discountState,
  { label: string; dot: string }
>;

export function StateBadge({ state }: Pick<Discount, "state">) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs whitespace-nowrap">
      <span
        aria-hidden="true"
        className={`size-1.5 rounded-full ${STATES[state].dot}`}
      />
      {STATES[state].label}
    </span>
  );
}

export function UsageMeter({
  label,
  limit,
  used,
}: {
  label: string;
  limit: number | null;
  used: number;
}) {
  return (
    <div className="grid w-24 gap-1 tabular-nums">
      <span>
        {formatCount(used)}{" "}
        <span className="text-muted-foreground text-xs">
          / {limit === null ? "unlimited" : formatCount(limit)}
        </span>
      </span>
      {limit === null ? null : (
        <meter
          aria-label={label}
          className={`bg-muted [&::-webkit-meter-bar]:bg-muted block h-1 w-full appearance-none overflow-hidden rounded-full [&::-moz-meter-bar]:bg-none [&::-webkit-meter-bar]:h-1 [&::-webkit-meter-bar]:border-0 [&::-webkit-meter-bar]:bg-none [&::-webkit-meter-optimum-value]:bg-none ${used >= limit ? "[&::-moz-meter-bar]:bg-destructive [&::-webkit-meter-optimum-value]:bg-destructive" : "[&::-moz-meter-bar]:bg-primary [&::-webkit-meter-optimum-value]:bg-primary"}`}
          max={limit}
          min={0}
          value={used}
        />
      )}
    </div>
  );
}

const TARGET_NAMES = {
  product: ["product", "products"],
  variant: ["variant", "variants"],
  category: ["category", "categories"],
  collection: ["collection", "collections"],
  inventory: ["stock", "stocks"],
} as const satisfies Record<
  DiscountModel.targetType,
  readonly [string, string]
>;

export const targetCount = (type: DiscountModel.targetType, count: number) =>
  `${formatCount(count)} ${TARGET_NAMES[type][count === 1 ? 0 : 1]}`;

const ROLE_NAMES = { BUY: "Buys", GET: "Gets" } as const;

const shareOfSales = ({
  discountGiven,
  revenue,
}: Pick<DiscountModel.facets, "discountGiven" | "revenue">) => {
  const [given, ...others] = discountGiven;
  const sold = revenue.find(({ currency }) => currency === given?.currency);
  return given && sold && sold.amount + given.amount > 0 && !others.length
    ? `${((given.amount / (sold.amount + given.amount)) * 100).toFixed(1)} % of sales`
    : undefined;
};

function AppliesTo({ discount }: { discount: DiscountModel.discountRow }) {
  const stores = useStores();
  const minimums = minimumText(discount.amounts);
  const limits = [
    minimums && `min ${minimums}`,
    discount.kind !== "BUY_GET" && discount.minQuantity > 1
      ? `from ${formatCount(discount.minQuantity)} items`
      : "",
    discount.storeIds &&
      formatList(
        stores
          .filter(({ id }) => discount.storeIds?.includes(id))
          .map(({ name }) => name),
      ),
  ].filter(Boolean);
  const minimum = limits.length ? (
    <span className="text-muted-foreground text-xs tabular-nums">
      {limits.join(" · ")}
    </span>
  ) : null;
  if (discount.appliesTo === "ORDER" && discount.kind !== "BUY_GET") {
    return (
      <div className="grid">
        Whole order
        {minimum}
      </div>
    );
  }
  const [only] = discount.targets;
  const roles = discount.kind === "BUY_GET";
  return (
    <div className="grid min-w-0">
      <span className="truncate">
        {(["BUY", "GET"] as const)
          .map((role) => {
            const group = discount.targets.filter(
              (target) => target.role === role,
            );
            const counts = group
              .map(({ type, count }) => targetCount(type, count))
              .join(" · ");
            if (!roles) {
              return counts;
            }
            return `${ROLE_NAMES[role]} ${counts || "any item"}`;
          })
          .filter(Boolean)
          .join(roles ? " → " : " · ")}
      </span>
      {discount.targets.length === 1 && only ? (
        <span className="text-muted-foreground truncate text-xs first-letter:uppercase">
          {only.name}
          {only.count > 1 ? ` +${formatCount(only.count - 1)}` : ""}
        </span>
      ) : null}
      {minimum}
    </div>
  );
}

export function DiscountStats({ facets }: { facets: DiscountModel.facets }) {
  return (
    <Stats
      items={[
        {
          label: "Live",
          value: formatCount(facets.state.live),
          hint: `${formatCount(facets.state.scheduled)} scheduled`,
        },
        {
          label: "Redemptions · 30 Days",
          value: formatCount(facets.redemptions),
          hint: "paid orders",
        },
        {
          label: "Discount Given · 30 Days",
          value: formatAmounts(facets.discountGiven),
          hint: shareOfSales(facets),
        },
        {
          label: "Ending Soon",
          value: formatCount(facets.endingSoon),
          hint: "within 7 days",
          tone: facets.endingSoon ? "warning" : undefined,
        },
      ]}
    />
  );
}

const FILTERS = DiscountModel.discountState.anyOf.map(
  ({ const: state }) => state,
);

export function Discounts({
  facets,
  listed,
  query,
  stale,
}: {
  facets: DiscountModel.facets;
  listed: DiscountsQuery;
  query: DiscountsQuery;
  stale: boolean;
}) {
  const navigate = useNavigate();
  const { inDefault } = useLocales();
  const { isNavigating } = useRouter();
  const [current, update] = useQueryState(query, (search) =>
    navigate({ to: "/discounts", search, replace: true }),
  );
  const { pages, fetchNext, hasNext, isFetching, error } = useInfiniteQuery(
    (index) => api.discounts.get.live({ query: pageQuery(listed, index) }),
    { next: (last) => last.length === PAGE_SIZE },
  );
  const discounts = pages.flat();
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <SearchInput
          aria-label="Search discounts"
          maxLength={100}
          name="search"
          onSearch={(q) => update({ q })}
          placeholder="Search name or code…"
          value={current.q}
        />
        <ToggleGroup
          aria-label="State"
          className="bg-muted flex-wrap p-0.5"
          onValueChange={([value]) => {
            if (value) {
              update({ state: FILTERS.find((state) => state === value) });
            }
          }}
          spacing={0.5}
          value={[current.state ?? "all"]}
        >
          {["all" as const, ...FILTERS].map((value) => (
            <ToggleGroupItem
              className="text-muted-foreground aria-pressed:bg-background aria-pressed:text-foreground h-7 aria-pressed:shadow-xs"
              key={value}
              value={value}
            >
              {value === "all" ? "All" : STATES[value].label}
              <span className="text-muted-foreground text-xs tabular-nums">
                {formatCount(facets.state[value])}
              </span>
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <Button
          className="sm:ml-auto"
          nativeButton={false}
          render={<Link to="/discounts/new" />}
          size="sm"
        >
          <PlusIcon data-icon="inline-start" />
          New Discount
        </Button>
      </div>
      {discounts.length || error ? (
        <div
          aria-busy={isNavigating || stale}
          className="flex flex-col gap-3 transition-opacity aria-busy:opacity-60"
        >
          <div className="bg-card overflow-hidden rounded-xl border">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="pl-4">Discount</TableHead>
                  <TableHead>Value</TableHead>
                  <TableHead className="hidden md:table-cell">
                    Applies To
                  </TableHead>
                  <TableHead className="hidden sm:table-cell">Usage</TableHead>
                  <TableHead className="hidden lg:table-cell">Period</TableHead>
                  <TableHead className="pr-4">Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {discounts.map((discount) => (
                  <TableRow className="relative" key={discount.id}>
                    <TableCell className="max-w-64 pl-4">
                      <div className="grid min-w-0">
                        <Link
                          className={`truncate font-medium ${ROW_LINK}`}
                          params={{ id: discount.id }}
                          to="/discounts/:id"
                        >
                          {inDefault(discount.name)}
                        </Link>
                        <span className="text-muted-foreground truncate text-xs">
                          {discount.automatic ? "Automatic" : null}
                          {!discount.automatic &&
                          discount.codes.count === 1 &&
                          discount.codes.first ? (
                            <code className="bg-muted rounded px-1 font-mono">
                              {discount.codes.first}
                            </code>
                          ) : null}
                          {discount.automatic || discount.codes.count === 1
                            ? null
                            : `${formatCount(discount.codes.count)} codes`}
                          {discount.oncePerCustomer
                            ? " · once per customer"
                            : ""}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell className="font-semibold whitespace-nowrap tabular-nums">
                      <div className="grid">
                        {valueText(discount)}
                        <MissingCurrencies discount={discount} />
                      </div>
                    </TableCell>
                    <TableCell className="hidden max-w-56 md:table-cell">
                      <AppliesTo discount={discount} />
                    </TableCell>
                    <TableCell className="hidden sm:table-cell">
                      {discount.automatic ? (
                        <span className="text-muted-foreground text-xs">
                          No code
                        </span>
                      ) : (
                        <UsageMeter
                          label={`${inDefault(discount.name)} usage`}
                          limit={discount.codes.limit}
                          used={discount.codes.used}
                        />
                      )}
                    </TableCell>
                    <TableCell className="hidden whitespace-nowrap tabular-nums lg:table-cell">
                      {periodText(discount)}
                    </TableCell>
                    <TableCell className="pr-4">
                      <StateBadge state={discount.state} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <LoadMore
            error={error}
            fetchNext={fetchNext}
            hasNext={hasNext}
            isFetching={isFetching}
            loaded={discounts.length}
            total={facets.state[listed.state ?? "all"]}
          />
        </div>
      ) : (
        <Empty className="border">
          <EmptyHeader>
            <EmptyTitle>No discounts found</EmptyTitle>
            <EmptyDescription>
              {listed.q || listed.state
                ? "Try another search, or clear the filters."
                : "Create a discount to give customers a code at checkout."}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}
    </>
  );
}
