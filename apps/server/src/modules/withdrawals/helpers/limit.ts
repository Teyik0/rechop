import { overLimit } from "@rechop/server/lib/rate-limit";

import { WithdrawalLimitReached } from "../errors";

const digest = (text: string) =>
  new Bun.CryptoHasher("sha256").update(text).digest("hex");

const networkOf = (ip: string) => {
  if (!ip.includes(":") || ip.includes(".")) {
    return ip;
  }
  const [head = "", tail] = ip.split("::");
  const groups = head ? head.split(":") : [];
  const ending = tail ? tail.split(":") : [];
  const zeros = tail === undefined ? 0 : 8 - groups.length - ending.length;
  return [...groups, ...Array.from({ length: zeros }, () => "0"), ...ending]
    .slice(0, 4)
    .join(":");
};

export async function limitSender(ip: string | null | undefined) {
  const over = ip && (await overLimit("withdrawal:ip", networkOf(ip)));
  return over ? new WithdrawalLimitReached() : undefined;
}

export async function mayReceive({
  email,
  storeId,
}: {
  email: string;
  storeId: string;
}) {
  const over =
    (await overLimit("withdrawal:email", digest(email))) ??
    (await overLimit("withdrawal:store", storeId));
  return !over;
}
