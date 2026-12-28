import { SNAPSHOT, withTenant } from "@rechop/server/lib/db";
import type { HostStore } from "@rechop/server/lib/hosts";
import { returnsHome } from "@rechop/server/lib/hosts/return-url";
import { eq } from "drizzle-orm";

import { orderTable } from "../../../../drizzle/schema";
import { hasAccount } from "../../customers/helpers/sheet";
import { ReturnUrlNotAllowed } from "../errors";
import type * as OrderModel from "../model";
import { limitCheckouts } from "./limit";

export type SitePages = Pick<
  OrderModel.checkoutBody,
  "cancelUrl" | "returnUrl" | "withdrawalUrl"
>;

const FIELDS = ["returnUrl", "cancelUrl", "withdrawalUrl"] as const;

async function checkedPages(
  shop: HostStore,
  sent: SitePages,
  origin: string | null,
) {
  const [returned, cancelled, withdrawn] = await Promise.all(
    FIELDS.map((field) => returnsHome(shop, sent[field], origin)),
  );
  if (!(returned && cancelled && withdrawn)) {
    const refused = [returned, cancelled, withdrawn].indexOf(undefined);
    const field = FIELDS[refused] as (typeof FIELDS)[number];
    return new ReturnUrlNotAllowed(field, sent[field]);
  }
  return {
    returnUrl: returned.url,
    cancelUrl: cancelled.url,
    withdrawalUrl: withdrawn.url,
    servedAt: returned.home === "served" ? returned.url.origin : undefined,
  };
}

export async function admit(
  shop: HostStore,
  sent: SitePages,
  {
    agent,
    customerId,
    ip,
    origin,
  }: {
    agent: boolean;
    customerId: string | null;
    ip?: string | null;
    origin: string | null;
  },
) {
  const pages = await checkedPages(shop, sent, origin);
  if (pages instanceof Error) {
    return pages;
  }
  return (await limitCheckouts(shop.id, { agent, customerId, ip })) ?? pages;
}

export async function withdrawalOf(
  organizationId: string,
  { customer, id, number, storeId }: OrderModel.orderResult,
) {
  const { address, ownsAccount } = await withTenant(
    organizationId,
    async (tx) => {
      const [order] = await tx
        .select({ address: orderTable.withdrawalUrl })
        .from(orderTable)
        .where(eq(orderTable.id, id));
      return {
        address: order?.address,
        ownsAccount:
          customer.id !== null && (await hasAccount(tx, customer.id)),
      };
    },
    SNAPSHOT,
  );
  const page =
    address &&
    (await returnsHome({ id: storeId, organizationId }, address, null));
  if (!page) {
    return null;
  }
  page.url.searchParams.set("order", String(number));
  return {
    href: page.url.href,
    signedIn: ownsAccount && page.home === "served",
  };
}
