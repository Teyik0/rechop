import { networkOf } from "@rechop/server/lib/network";
import { overLimit } from "@rechop/server/lib/rate-limit";

import { WithdrawalLimitReached } from "../errors";

export async function limitSender(ip: string | null | undefined) {
  const over = ip && (await overLimit("withdrawal:ip", networkOf(ip)));
  return over ? new WithdrawalLimitReached() : undefined;
}
