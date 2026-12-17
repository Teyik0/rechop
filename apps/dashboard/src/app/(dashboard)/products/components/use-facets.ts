import type * as ProductModel from "@rechop/server/modules/products/model";
import { useQuery } from "@teyik0/furin/client";
import { useRouter } from "@teyik0/furin/link";
import { useEffect, useState } from "react";

import { api } from "../../../../lib/api";

const RECOUNT_EVERY_MS = 2000;

export function useFacets(query: ProductModel.facetsQuery) {
  const { refresh } = useRouter();
  const { data, error } = useQuery(api.products.facets.get.live({ query }));
  const [recount, setRecount] = useState<{
    facets: ProductModel.facets;
    of: ProductModel.facets;
  }>();
  const latest = recount && recount.of === data ? recount.facets : data;
  const [shown, setShown] = useState({
    facets: latest,
    storeId: query.storeId,
  });
  if (latest && latest !== shown.facets) {
    setShown({ facets: latest, storeId: query.storeId });
  }
  const [stalled, setStalled] = useState(false);
  const preparing = latest?.preparing ?? false;

  useEffect(() => {
    if (!(preparing && data)) {
      return;
    }
    const timer = setInterval(async () => {
      const { data: facets, error: pollError } = await api.products.facets.get({
        query,
      });
      setStalled(Boolean(pollError));
      if (pollError) {
        return;
      }
      setRecount({ facets, of: data });
      if (!facets.preparing) {
        await refresh();
      }
    }, RECOUNT_EVERY_MS);
    return () => {
      clearInterval(timer);
      setStalled(false);
    };
  }, [data, preparing, query, refresh]);

  return {
    facets:
      latest ??
      (error || shown.storeId !== query.storeId ? undefined : shown.facets),
    failed: Boolean(error),
    loading: !(latest || error),
    stalled,
  };
}
