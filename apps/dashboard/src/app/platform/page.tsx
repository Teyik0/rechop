import type * as PlatformModel from "@rechop/server/modules/platform/model";
import { Await, defer, defineRoute } from "@teyik0/furin";
import { useNavigate } from "@teyik0/furin/link";
import type { ComponentProps } from "react";

import { useQueryState } from "../../components/filters";
import { ListSkeleton } from "../../components/skeletons";
import { Stats } from "../../components/stats";
import { api } from "../../lib/api";
import { formatCount, formatPrice } from "../../lib/format";
import { MerchantsTable } from "./components/merchants-table";
import type { MerchantsQuery } from "./components/merchants-toolbar";
import {
  matching,
  merchantsQuery,
  MerchantsToolbar,
} from "./components/merchants-toolbar";
import { PlatformPage } from "./components/platform-page";
import { SetupStops } from "./components/setup-stops";
import { NEW_DAYS } from "./constants";

export const route = defineRoute("/platform/")
  .config({ mode: "ssr", query: merchantsQuery })
  .loader(({ headers: { cookie } }) => {
    const merchants = (async () => {
      const { data, error } = await api.platform.merchants.get({
        headers: { cookie },
      });
      if (error) {
        throw error;
      }
      return data;
    })();
    return defer({ merchants });
  })
  .head(() => ({ meta: [{ title: "Merchants — Rechop Platform" }] }))
  .page(({ merchants, query }) => (
    <PlatformPage section="Merchants">
      <h1 className="text-2xl font-semibold tracking-tight">Merchants</h1>
      <Await fallback={<ListSkeleton />} resolve={merchants}>
        {(all) => <Merchants merchants={all} query={query} />}
      </Await>
    </PlatformPage>
  ));

function Merchants({
  merchants,
  query,
}: {
  merchants: PlatformModel.merchant[];
  query: MerchantsQuery;
}) {
  const navigate = useNavigate();
  const state = useQueryState(query, (search) =>
    navigate({ to: "/platform", search, replace: true }),
  );
  const [current, update] = state;
  return (
    <>
      <Stats items={statsOf(merchants)} />
      <SetupStops
        merchants={merchants}
        onStep={(step) => update({ state: undefined, step })}
        step={current.step}
      />
      <MerchantsToolbar merchants={merchants} state={state} />
      <MerchantsTable merchants={matching(merchants, current)} />
    </>
  );
}

const totalOf = (
  merchants: PlatformModel.merchant[],
  of: "amount" | "fees",
) => {
  const totals = new Map<PlatformModel.sales[number]["currency"], number>();
  for (const { currency, ...sale } of merchants.flatMap(({ sales }) => sales)) {
    totals.set(currency, (totals.get(currency) ?? 0) + sale[of]);
  }
  const [first = "—", ...others] = [...totals]
    .toSorted(([, a], [, b]) => b - a)
    .map(([currency, amount]) => formatPrice(amount, currency));
  return {
    value: first,
    hint: others.length ? `+ ${others.join(" + ")}` : undefined,
  };
};

function statsOf(
  merchants: PlatformModel.merchant[],
): ComponentProps<typeof Stats>["items"] {
  const since = Date.now() - NEW_DAYS * 86_400_000;
  const joined = merchants.filter(
    ({ createdAt }) => new Date(createdAt).getTime() >= since,
  );
  return [
    {
      label: "Merchants",
      value: formatCount(merchants.length),
      hint: `+${formatCount(joined.length)} in ${NEW_DAYS} days`,
    },
    {
      label: "Selling",
      value: formatCount(
        merchants.filter(({ state }) => state === "SELLING").length,
      ),
      hint: "in 30 days",
    },
    { label: "Their Sales · 30 Days", ...totalOf(merchants, "amount") },
    { label: "Rechop Fees · 30 Days", ...totalOf(merchants, "fees") },
  ];
}
