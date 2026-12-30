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
import { useRouter } from "@teyik0/furin/link";
import type { UnwrapSchema } from "elysia";
import { t } from "elysia";
import { PlusIcon } from "lucide-react";

import { SearchInput, useQueryState } from "../../../../../components/filters";
import { Link, useNavigate } from "../../../../../components/link";
import { LoadMore } from "../../../../../components/load-more";
import { ROW_LINK } from "../../../../../components/row-link";
import { Stats } from "../../../../../components/stats";
import { api } from "../../../../../lib/api";
import {
  formatAmounts,
  formatCount,
  formatList,
  formatPercent,
  formatPrice,
  formatShopDay,
  plural,
} from "../../../../../lib/format";
import { useLocales } from "../../../../../lib/locales";
import { useStores } from "../../../../../lib/stores";
import { m } from "../../../../../paraglide/messages";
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
      return [
        m.discounts_bought(plural(minQuantity)),
        percent === 100
          ? m.discounts_free(plural(getQuantity ?? 1))
          : m.discounts_at({
              percent: percent ?? 0,
              shown: formatCount(getQuantity ?? 1),
            }),
      ].join(", ");
    case "FREE_SHIPPING":
      return m.discounts_free_shipping();
    case "FIXED_PRICE":
      return m.discounts_group_price({
        price: values.join(" / "),
        shown: formatCount(minQuantity),
      });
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
      {m.discounts_not_in({ currencies: missing.join(", ") })}
    </span>
  ) : null;
}

export const periodText = ({ startsAt, endsAt, state }: Discount) => {
  if (state === "scheduled") {
    return endsAt
      ? `${formatShopDay(startsAt)} → ${formatShopDay(endsAt)}`
      : m.discounts_from_day({ day: formatShopDay(startsAt) });
  }
  return endsAt
    ? m.discounts_until_day({ day: formatShopDay(endsAt) })
    : m.discounts_no_end();
};

export const STATES = {
  live: { label: m.discounts_state_live, dot: "bg-success" },
  scheduled: { label: m.discounts_state_scheduled, dot: "bg-primary" },
  ended: { label: m.discounts_state_ended, dot: "bg-muted-foreground" },
  used_up: { label: m.discounts_state_used_up, dot: "bg-destructive" },
  disabled: {
    label: m.discounts_state_disabled,
    dot: "bg-muted-foreground/50",
  },
} as const satisfies Record<
  DiscountModel.discountState,
  { label: () => string; dot: string }
>;

export function StateBadge({ state }: Pick<Discount, "state">) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs whitespace-nowrap">
      <span
        aria-hidden="true"
        className={`size-1.5 rounded-full ${STATES[state].dot}`}
      />
      {STATES[state].label()}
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
          / {limit === null ? m.discounts_unlimited() : formatCount(limit)}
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

const TARGET_COUNTS = {
  product: m.discounts_count_product,
  variant: m.discounts_count_variant,
  category: m.discounts_count_category,
  collection: m.discounts_count_collection,
  inventory: m.common_stocks,
} as const satisfies Record<
  DiscountModel.targetType,
  (inputs: ReturnType<typeof plural>) => string
>;

export const targetCount = (type: DiscountModel.targetType, count: number) =>
  TARGET_COUNTS[type](plural(count));

const ROLE_ITEMS = { BUY: m.discounts_buys, GET: m.discounts_gets } as const;

const shareOfSales = ({
  discountGiven,
  revenue,
}: Pick<DiscountModel.facets, "discountGiven" | "revenue">) => {
  const [given, ...others] = discountGiven;
  const sold = revenue.find(({ currency }) => currency === given?.currency);
  return given && sold && sold.amount + given.amount > 0 && !others.length
    ? m.discounts_share_of_sales({
        share: formatPercent(given.amount / (sold.amount + given.amount)),
      })
    : undefined;
};

function AppliesTo({ discount }: { discount: DiscountModel.discountRow }) {
  const stores = useStores();
  const minimums = minimumText(discount.amounts);
  const limits = [
    minimums && m.discounts_minimum({ amount: minimums }),
    discount.kind !== "BUY_GET" && discount.minQuantity > 1
      ? m.discounts_from_items(plural(discount.minQuantity))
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
        {m.discounts_whole_order()}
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
            return ROLE_ITEMS[role]({
              items: counts || m.discounts_any_item(),
            });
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
          label: m.discounts_state_live(),
          value: formatCount(facets.state.live),
          hint: m.discounts_scheduled_count(plural(facets.state.scheduled)),
        },
        {
          label: m.discounts_redemptions(),
          value: formatCount(facets.redemptions),
          hint: m.discounts_redemptions_hint(),
        },
        {
          label: m.discounts_given_30(),
          value: formatAmounts(facets.discountGiven),
          hint: shareOfSales(facets),
        },
        {
          label: m.discounts_ending_soon(),
          value: formatCount(facets.endingSoon),
          hint: m.discounts_ending_soon_hint(),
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
          aria-label={m.discounts_search()}
          maxLength={100}
          name="search"
          onSearch={(q) => update({ q })}
          placeholder={m.discounts_search_placeholder()}
          value={current.q}
        />
        <ToggleGroup
          aria-label={m.discounts_state()}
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
              {value === "all"
                ? m.discounts_state_all()
                : STATES[value].label()}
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
          {m.discounts_new()}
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
                  <TableHead className="pl-4">{m.discounts_column()}</TableHead>
                  <TableHead>{m.discounts_value()}</TableHead>
                  <TableHead className="hidden md:table-cell">
                    {m.discounts_applies_to()}
                  </TableHead>
                  <TableHead className="hidden sm:table-cell">
                    {m.discounts_usage()}
                  </TableHead>
                  <TableHead className="hidden lg:table-cell">
                    {m.discounts_period()}
                  </TableHead>
                  <TableHead className="pr-4">{m.common_status()}</TableHead>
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
                          {discount.automatic ? m.discounts_automatic() : null}
                          {!discount.automatic &&
                          discount.codes.count === 1 &&
                          discount.codes.first ? (
                            <code className="bg-muted rounded px-1 font-mono">
                              {discount.codes.first}
                            </code>
                          ) : null}
                          {discount.automatic || discount.codes.count === 1
                            ? null
                            : m.discounts_codes_count(
                                plural(discount.codes.count),
                              )}
                          {discount.oncePerCustomer
                            ? ` · ${m.discounts_once()}`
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
                          {m.discounts_no_code()}
                        </span>
                      ) : (
                        <UsageMeter
                          label={m.discounts_usage_of({
                            name: inDefault(discount.name),
                          })}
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
            <EmptyTitle>{m.discounts_none_found()}</EmptyTitle>
            <EmptyDescription>
              {listed.q || listed.state
                ? m.common_no_match()
                : m.discounts_none_yet()}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}
    </>
  );
}
