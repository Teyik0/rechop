import type * as OrderModel from "@rechop/server/modules/orders/model";

export const LOCATION_COOKIE = "parcels_location";
export const ALL_LOCATIONS = "all";

export const STEPS = ["PENDING", "PREPARED", "SHIPPED"] as const;
export type Step = (typeof STEPS)[number];

export const PAGE_SIZE = 25;

export const listOf = ({
  locationId,
  q,
  shipping,
}: {
  locationId: string | undefined;
  q: string | undefined;
  shipping: Step;
}) =>
  ({
    locationId,
    q,
    shipping: [shipping] as [Step],
    sortBy: "createdAt",
    sortDir: shipping === "SHIPPED" ? "desc" : "asc",
    take: PAGE_SIZE,
  }) satisfies OrderModel.getQuery;

export type Listed = ReturnType<typeof listOf>;

export const pageQuery = (listed: Listed, index = 0) => ({
  ...listed,
  skip: index * PAGE_SIZE,
});

export const EMPTY = {
  PENDING: "Nothing to prepare",
  PREPARED: "Nothing to ship",
  SHIPPED: "Nothing on its way",
} satisfies Record<Step, string>;
