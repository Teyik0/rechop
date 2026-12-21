import { env } from "@rechop/server/lib/env";

import type { References } from "../../shared";
import {
  LOOPBACK_NAME,
  MAX_STORE_SITES,
  NUMERIC_HOST,
  PROOF_LABEL,
} from "../constants";
import { SiteNotAllowed, StoreSiteLimit } from "../errors";
import type * as StoreModel from "../model";

const dashboardHost = new URL(env.DASHBOARD_URL).hostname;

const platformDomain =
  dashboardHost.split(".").length > 2
    ? dashboardHost.slice(dashboardHost.indexOf(".") + 1)
    : dashboardHost;

const LOOPBACK = new RegExp(`^${LOOPBACK_NAME}$`, "u");
const NUMERIC = new RegExp(NUMERIC_HOST, "u");

const MAX_PROVEN_HOST = 253 - `${PROOF_LABEL}.`.length;

const claimable = (host: string) =>
  host.length <= MAX_PROVEN_HOST &&
  host.includes(".") &&
  !host.includes(":") &&
  !LOOPBACK.test(host) &&
  !NUMERIC.test(host) &&
  host !== platformDomain &&
  !host.endsWith(`.${platformDomain}`);

export const proofOf = (
  organizationId: string,
  host: string,
): StoreModel.siteProof => ({
  name: `${PROOF_LABEL}.${host}`,
  value: `rechop-verify=${new Bun.CryptoHasher("sha256", env.BETTER_AUTH_SECRET)
    .update(`site:${organizationId}:${host}`)
    .digest("hex")}`,
});

export function planSites(
  held: string[],
  { add = [], remove = [] }: References,
  served: string[],
) {
  const dropped = remove.filter((host) => held.includes(host));
  const claimed = add.filter((host) => !held.includes(host));
  const refused = claimed.filter(
    (host) => !claimable(host) || served.includes(host),
  );
  return {
    problems: refused.length > 0 ? [new SiteNotAllowed(refused)] : [],
    claimed,
    dropped,
    overLimit:
      held.length - dropped.length + claimed.length > MAX_STORE_SITES
        ? new StoreSiteLimit()
        : undefined,
  };
}
