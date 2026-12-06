import * as DiscountModel from "@spice-world/server/modules/discounts/model";
import { Button } from "@spice-world/ui/components/button";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@spice-world/ui/components/empty";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@spice-world/ui/components/table";
import {
  ToggleGroup,
  ToggleGroupItem,
} from "@spice-world/ui/components/toggle-group";
import { useInfiniteQuery } from "@teyik0/furin/client";
import { Link, useNavigate, useRouter } from "@teyik0/furin/link";
import type { UnwrapSchema } from "elysia";
import { t } from "elysia";
import { PlusIcon } from "lucide-react";
import { useDeferredValue } from "react";

import { SearchInput, useQueryState } from "../../../../components/filters";
import { LoadMore } from "../../../../components/load-more";
import { ROW_LINK } from "../../../../components/row-link";
import { Stats } from "../../../../components/stats";
import { api } from "../../../../lib/api";
import {
  formatCount,
  formatPrice,
  formatShopDay,
} from "../../../../lib/format";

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
  "kind" | "value" | "startsAt" | "endsAt" | "state"
>;

export const valueText = ({
  kind,
  value,
}: Pick<Discount, "kind" | "value">) => {
  if (kind === "FREE_SHIPPING") {
    return "Free shipping";
  }
  return kind === "PERCENT" ? `−${value} %` : `−${formatPrice(value ?? 0)}`;
};

export const periodText = ({
  startsAt,
  endsAt,
  state,
}: Pick<Discount, "startsAt" | "endsAt" | "state">) => {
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

function AppliesTo({ discount }: { discount: DiscountModel.discountRow }) {
  const minimum = discount.minSubtotal ? (
    <span className="text-muted-foreground text-xs tabular-nums">
      min {formatPrice(discount.minSubtotal)}
    </span>
  ) : null;
  if (discount.appliesTo === "ORDER") {
    return (
      <div className="grid">
        Whole order
        {minimum}
      </div>
    );
  }
  const [only] = discount.targets;
  return (
    <div className="grid min-w-0">
      <span className="truncate">
        {discount.targets
          .map(({ type, count }) => targetCount(type, count))
          .join(" · ")}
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
          value: formatPrice(facets.discountGiven),
          hint: facets.revenue
            ? `${((facets.discountGiven / (facets.revenue + facets.discountGiven)) * 100).toFixed(1)} % of sales`
            : undefined,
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
  query,
}: {
  facets: DiscountModel.facets;
  query: DiscountsQuery;
}) {
  const navigate = useNavigate();
  const { isNavigating } = useRouter();
  const [current, update] = useQueryState(query, (search) =>
    navigate({ to: "/discounts", search, replace: true }),
  );
  const listed = useDeferredValue(query);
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
          aria-busy={isNavigating || listed !== query}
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
                          {discount.name}
                        </Link>
                        <span className="text-muted-foreground truncate text-xs">
                          {discount.codes.count === 1 &&
                          discount.codes.first ? (
                            <code className="bg-muted rounded px-1 font-mono">
                              {discount.codes.first}
                            </code>
                          ) : (
                            `${formatCount(discount.codes.count)} codes`
                          )}
                          {discount.oncePerCustomer
                            ? " · once per customer"
                            : ""}
                        </span>
                      </div>
                    </TableCell>
                    <TableCell className="font-semibold whitespace-nowrap tabular-nums">
                      {valueText(discount)}
                    </TableCell>
                    <TableCell className="hidden max-w-56 md:table-cell">
                      <AppliesTo discount={discount} />
                    </TableCell>
                    <TableCell className="hidden sm:table-cell">
                      <UsageMeter
                        label={`${discount.name} usage`}
                        limit={discount.codes.limit}
                        used={discount.codes.used}
                      />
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
