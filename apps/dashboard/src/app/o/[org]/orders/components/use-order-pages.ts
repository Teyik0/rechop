import { useInfiniteQuery } from "@teyik0/furin/client";

import { api } from "../../../../../lib/api";
import { PAGE_SIZE } from "../constants";
import type { OrdersQuery } from "../query";
import { facetsOf, listOf, pageQuery } from "../query";

export function useOrderPages(shown: OrdersQuery) {
  const listed = listOf(shown);
  const pageAt = (index: number) =>
    api.orders.get.live({ query: pageQuery(listed, index) });
  const { pages, ...infinite } = useInfiniteQuery(pageAt, {
    next: (last) => last.length === PAGE_SIZE,
  });
  const reload = async () => {
    const answers = await Promise.all([
      api.orders.facets.get.live({ query: facetsOf(shown) }),
      ...Array.from({ length: Math.max(pages.length, 1) }, (_, index) =>
        pageAt(index),
      ),
    ]);
    return answers.every(({ error }) => !error);
  };
  return {
    infinite,
    loaded: pages.length > 0,
    orders: [
      ...new Map(pages.flat().map((order) => [order.id, order])).values(),
    ],
    reload,
  };
}

export type OrderPages = ReturnType<typeof useOrderPages>;
