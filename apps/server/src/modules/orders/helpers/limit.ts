import { networkOf } from "@rechop/server/lib/network";
import { overLimit } from "@rechop/server/lib/rate-limit";

import { CheckoutLimitReached } from "../errors";

export async function limitGuests(storeId: string, ip?: string | null) {
  const over =
    ip && (await overLimit("checkout:guest", `${storeId}:${networkOf(ip)}`));
  return over ? new CheckoutLimitReached() : undefined;
}
