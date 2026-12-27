import { networkOf } from "@rechop/server/lib/network";
import { overLimit } from "@rechop/server/lib/rate-limit";

import { CheckoutLimitReached } from "../errors";

export async function limitCheckouts(
  storeId: string,
  { customerId, ip }: { customerId: string | null; ip?: string | null },
) {
  const guest = ip ? `${storeId}:${networkOf(ip)}` : undefined;
  const over = customerId
    ? await overLimit("checkout:customer", customerId)
    : guest && (await overLimit("checkout:guest", guest));
  return over ? new CheckoutLimitReached() : undefined;
}
