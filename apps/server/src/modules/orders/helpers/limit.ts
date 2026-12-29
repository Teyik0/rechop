import { networkOf } from "@rechop/server/lib/network";
import { overLimit } from "@rechop/server/lib/rate-limit";

import { CheckoutLimitReached } from "../errors";

const counted = async (
  storeId: string,
  {
    agent,
    customerId,
    ip,
  }: { agent: boolean; customerId: string | null; ip?: string | null },
) => {
  if (customerId) {
    return await overLimit("checkout:customer", customerId);
  }
  const network = `${storeId}:${ip ? networkOf(ip) : ""}`;
  if (agent) {
    return await overLimit("checkout:agent", network);
  }
  return ip ? await overLimit("checkout:guest", network) : undefined;
};

export async function limitCheckouts(...asked: Parameters<typeof counted>) {
  return (await counted(...asked)) ? new CheckoutLimitReached() : undefined;
}
