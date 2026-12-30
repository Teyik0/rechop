import type * as OrderModel from "@rechop/server/modules/orders/model";
import { useEffect, useEffectEvent, useState } from "react";
import { toast } from "sonner";

import { api } from "../../../../../lib/api";
import { m } from "../../../../../paraglide/messages";
import type { OrdersQuery } from "../query";
import { facetsOf, locationOf } from "../query";
import { ring, useSoundOn } from "./sound";

const POLL_MS = 15_000;
const ANSWER_MS = 10_000;

const lastOf = ({ lastToPrepare }: OrderModel.facets) =>
  lastToPrepare ? new Date(lastToPrepare).getTime() : 0;

const hasNew = (before: OrderModel.facets, now: OrderModel.facets) =>
  now.toPrepare > before.toPrepare || lastOf(now) > lastOf(before);

const readCounts = async (locationId: string | undefined) => {
  const { data } = await api.orders.facets.get({
    query: { locationId },
    fetch: { signal: AbortSignal.timeout(ANSWER_MS) },
  });
  return data;
};

const failedAfter = async (ms: number) => {
  await new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
  return false;
};

export function useNewOrders({
  facets,
  reload,
  shown,
}: {
  facets: OrderModel.facets;
  reload: () => Promise<boolean>;
  shown: OrdersQuery;
}) {
  const [live, setLive] = useState(true);
  const soundOn = useSoundOn();
  const locationId = locationOf(shown);

  const startFrom = useEffectEvent(() => {
    const { locationId: _, ...filters } = facetsOf(shown);
    return Object.values(filters).every((value) => value === undefined)
      ? facets
      : undefined;
  });
  const isIdle = useEffectEvent(() => document.hidden && !soundOn);
  const reloadShown = useEffectEvent(reload);

  useEffect(() => {
    let seen = startFrom();
    let outdated = !seen;
    let polling = false;
    let stopped = false;

    const compare = async (counts: OrderModel.facets) => {
      if (seen) {
        if (hasNew(seen, counts)) {
          ring();
          toast.info(m.orders_new_order());
        }
        outdated ||= JSON.stringify(seen) !== JSON.stringify(counts);
      }
      seen = counts;
      if (outdated) {
        outdated = !(await Promise.race([
          reloadShown(),
          failedAfter(ANSWER_MS),
        ]));
      }
      return !outdated;
    };
    const isUpToDate = async () => {
      try {
        const counts = await readCounts(locationId);
        return stopped || (counts !== null && (await compare(counts)));
      } catch {
        return false;
      }
    };

    const poll = async () => {
      if (polling || isIdle()) {
        return;
      }
      polling = true;
      const upToDate = await isUpToDate();
      polling = false;
      if (!stopped) {
        setLive(upToDate);
      }
    };

    if (!seen) {
      poll();
    }
    const timer = setInterval(poll, POLL_MS);
    document.addEventListener("visibilitychange", poll);
    window.addEventListener("online", poll);
    return () => {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", poll);
      window.removeEventListener("online", poll);
    };
  }, [locationId]);

  return { live, soundOn };
}
