import { networkOf } from "@rechop/server/lib/network";
import type { LIMITS } from "@rechop/server/lib/rate-limit";
import { admitUse, giveBack, overLimit } from "@rechop/server/lib/rate-limit";
import { log } from "evlog";

import {
  CodeLimitReached,
  GoogleLimitReached,
  SignInLimitReached,
} from "../errors";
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
    network ? ["account-code:network-all", network] : undefined,
    network
      ? ["account-code:network-address", `${address}:${network}`]
      : undefined,
    ["account-code:email", mailbox],
    ["account-code:address", address],
    ["account-code:platform", ""],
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
      if (limit === "account-code:platform") {
        log.warn({ action: "account_codes_capped", resetAt: refused.resetAt });
      }
      return new CodeLimitReached(refused.resetAt);
    }
  }
}

export async function limitGoogle(
  storeId: string,
  ip?: string | null,
): Promise<GoogleLimitReached | undefined> {
  const refused =
    ip &&
    (await overLimit("account-google:store", `${storeId}:${networkOf(ip)}`));
  return refused ? new GoogleLimitReached(refused.resetAt) : undefined;
}

export async function countPasswordTry(
  asker: Asker,
): Promise<SignInLimitReached | { forgive: () => Promise<void> }> {
  const counted: { id: string; limit: Counted[0]; resetAt: Date }[] = [];
  const forgive = async () => {
    await Promise.all(
      counted.map(({ id, limit, resetAt }) => giveBack(limit, id, resetAt)),
    );
  };
  for (const [limit, id] of failures(asker)) {
    // biome-ignore lint/performance/noAwaitInLoops: a try refused by one limit does not count in the next
    const { over, resetAt } = await admitUse(limit, id);
    if (over) {
      await forgive();
      return new SignInLimitReached(resetAt);
    }
    counted.push({ id, limit, resetAt });
  }
  return { forgive };
}
