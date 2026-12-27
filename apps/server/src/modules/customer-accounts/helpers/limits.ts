import { networkOf } from "@rechop/server/lib/network";
import type { LIMITS } from "@rechop/server/lib/rate-limit";
import { countUse, overLimit, usedOf } from "@rechop/server/lib/rate-limit";

import { CodeLimitReached, SignInLimitReached } from "../errors";
import { emailKey } from "./secrets";

export interface Asker {
  email: string;
  ip?: string | null;
  organizationId: string;
  storeId: string;
}

type Counted = [keyof typeof LIMITS, string];

const present = (limits: (Counted | undefined)[]) =>
  limits.filter((limit) => limit !== undefined);

const sends = ({ email, ip, organizationId, storeId }: Asker) => {
  const address = emailKey(email);
  const network = ip ? networkOf(ip) : undefined;
  const mailbox = `${organizationId}:${address}`;
  return present([
    network ? ["account-code:store", `${storeId}:${network}`] : undefined,
    network ? ["account-code:network", `${mailbox}:${network}`] : undefined,
    network ? ["account-code:network-day", `${mailbox}:${network}`] : undefined,
    ["account-code:email", mailbox],
    ["account-code:address", address],
  ]);
};

const failures = ({ email, ip, organizationId, storeId }: Asker) =>
  present([
    ["account-password:email", `${organizationId}:${emailKey(email)}`],
    ip
      ? ["account-password:network", `${storeId}:${networkOf(ip)}`]
      : undefined,
  ]);

export async function limitCodes(
  asker: Asker,
): Promise<CodeLimitReached | undefined> {
  for (const [limit, id] of sends(asker)) {
    // biome-ignore lint/performance/noAwaitInLoops: a send refused by one limit does not count in the next
    const refused = await overLimit(limit, id);
    if (refused) {
      return new CodeLimitReached(refused.resetAt);
    }
  }
}

export async function passwordClosed(asker: Asker) {
  const windows = await Promise.all(
    failures(asker).map(([limit, id]) => usedOf(limit, id)),
  );
  const closed = windows.find(({ max, used }) => used >= max);
  return closed?.resetAt && new SignInLimitReached(closed.resetAt);
}

export async function countFailure(asker: Asker) {
  await Promise.all(failures(asker).map(([limit, id]) => countUse(limit, id)));
}
