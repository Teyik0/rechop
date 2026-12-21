import { overLimit } from "@rechop/server/lib/rate-limit";

import { DiscountAttemptsExceeded } from "../errors";

export async function limitAttempts(userId: string, ip?: string | null) {
  const over =
    (await overLimit("discount:user", userId)) ??
    (ip ? await overLimit("discount:ip", ip) : undefined);
  return over && new DiscountAttemptsExceeded();
}
