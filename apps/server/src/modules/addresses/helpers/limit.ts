import { overLimit } from "@rechop/server/lib/rate-limit";

import { AddressLimitReached } from "../errors";

export async function limitSearches(userId: string) {
  const over =
    (await overLimit("address:user", userId)) ??
    (await overLimit("address:platform"));
  return over && new AddressLimitReached(over.resetAt);
}
