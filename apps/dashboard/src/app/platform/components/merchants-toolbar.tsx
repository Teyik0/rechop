import { MERCHANT_STATES } from "@rechop/server/modules/platform/constants";
import * as PlatformModel from "@rechop/server/modules/platform/model";
import { Button } from "@rechop/ui/components/button";
import type { UnwrapSchema } from "elysia";
import { t } from "elysia";
import { XIcon } from "lucide-react";

import type { QueryState } from "../../../components/filters";
import { SearchInput } from "../../../components/filters";
import { formatCount } from "../../../lib/format";
import { STATES, STEPS } from "../constants";

export const merchantsQuery = t.Object({
  search: t.Optional(t.String()),
  state: t.Optional(PlatformModel.merchantState),
  step: t.Optional(PlatformModel.setupStep),
});
export type MerchantsQuery = UnwrapSchema<typeof merchantsQuery>;

const plain = (text: string) =>
  text.normalize("NFD").replaceAll(/\p{M}/gu, "").toLowerCase();

export const matching = (
  merchants: PlatformModel.merchant[],
  { search = "", state, step }: MerchantsQuery,
) => {
  const words = plain(search);
  return merchants
    .filter(
      ({ missing, name, owner, ...merchant }) =>
        (!state || merchant.state === state) &&
        (!step || missing[0] === step) &&
        plain(`${name} ${owner?.name ?? ""} ${owner?.email ?? ""}`).includes(
          words,
        ),
    )
    .toSorted(
      (a, b) =>
        MERCHANT_STATES.indexOf(a.state) - MERCHANT_STATES.indexOf(b.state) ||
        a.missing.length - b.missing.length,
    );
};

export function MerchantsToolbar({
  merchants,
  state: [current, update],
}: {
  merchants: PlatformModel.merchant[];
  state: QueryState<MerchantsQuery>;
}) {
  const filters = [
    { label: "All", value: undefined, total: merchants.length },
    ...MERCHANT_STATES.map((value) => ({
      label: STATES[value].label,
      value,
      total: merchants.filter(({ state }) => state === value).length,
    })),
  ];
  return (
    <div className="flex flex-wrap items-center gap-2">
      <SearchInput
        aria-label="Search merchants"
        name="search"
        onSearch={(search) => update({ search })}
        placeholder="Search name or email…"
        value={current.search}
      />
      {filters.map(({ label, total, value }) => (
        <Button
          aria-pressed={!current.step && current.state === value}
          className="aria-pressed:border-primary aria-pressed:bg-primary/15 dark:aria-pressed:border-primary dark:aria-pressed:bg-primary/20"
          key={label}
          onClick={() => update({ state: value, step: undefined })}
          variant="outline"
        >
          {label}
          <span className="text-muted-foreground font-normal tabular-nums">
            {formatCount(total)}
          </span>
        </Button>
      ))}
      {current.step ? (
        <Button
          aria-label={`Remove the filter on ${STEPS[current.step].short}`}
          onClick={() => update({ step: undefined })}
          variant="secondary"
        >
          Stopped at {STEPS[current.step].short}
          <XIcon data-icon="inline-end" />
        </Button>
      ) : null}
    </div>
  );
}
