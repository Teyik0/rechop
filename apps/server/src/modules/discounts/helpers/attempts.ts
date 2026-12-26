import { networkOf } from "@rechop/server/lib/network";
import { giveBack, overLimit } from "@rechop/server/lib/rate-limit";

import { DiscountAttemptsExceeded } from "../errors";

interface Guesser {
  ip?: string | null;
  userId?: string | null;
}

const guesserOf = ({ ip, userId }: Guesser) =>
  userId ?? (ip ? networkOf(ip) : undefined);

export async function limitAttempts(from: Guesser) {
  const guesser = guesserOf(from);
  const over =
    (guesser ? await overLimit("discount:user", guesser) : undefined) ??
    (from.ip ? await overLimit("discount:ip", from.ip) : undefined);
  return over && new DiscountAttemptsExceeded();
}

export async function forgiveAttempt(from: Guesser) {
  const guesser = guesserOf(from);
  if (guesser) {
    await giveBack("discount:user", guesser);
  }
  if (from.ip) {
    await giveBack("discount:ip", from.ip);
  }
}
