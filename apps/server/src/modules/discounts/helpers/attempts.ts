import { networkOf } from "@rechop/server/lib/network";
import { countUse, giveBack } from "@rechop/server/lib/rate-limit";

import { DiscountAttemptsExceeded } from "../errors";

interface Guesser {
  customerId?: string | null;
  ip?: string | null;
}

export async function countAttempt({ customerId, ip }: Guesser) {
  const guesser = customerId ?? (ip ? networkOf(ip) : undefined);
  const limits = [
    ["discount:user", guesser],
    ["discount:ip", ip],
  ] as const;
  const counted: Parameters<typeof giveBack>[] = [];
  for (const [limit, id] of limits) {
    if (id) {
      // biome-ignore lint/performance/noAwaitInLoops: an attempt refused by the first limit does not count in the second
      const { over, resetAt } = await countUse(limit, id);
      if (over) {
        return new DiscountAttemptsExceeded();
      }
      counted.push([limit, id, resetAt]);
    }
  }
  return {
    forgive: async () => {
      await Promise.all(counted.map((use) => giveBack(...use)));
    },
  };
}

export async function limitAttempts(from: Guesser) {
  const attempt = await countAttempt(from);
  return attempt instanceof Error ? attempt : undefined;
}
