import { createHash, timingSafeEqual } from "node:crypto";

import type { IpServer } from "@spice-world/server/client";
import {
  callerIp,
  PROXY_SECRET_HEADER,
  SHOPPER_IP_HEADER,
} from "@spice-world/server/client";

const digest = (value: string) => createHash("sha256").update(value).digest();

export const shopperIp = (
  request: Request,
  server: IpServer | null | undefined,
  secret: string | undefined,
  behindEdge: boolean,
) => {
  const sent = request.headers.get(PROXY_SECRET_HEADER);
  const proxied =
    secret && sent && timingSafeEqual(digest(sent), digest(secret));
  return (
    (proxied ? request.headers.get(SHOPPER_IP_HEADER) : undefined) ??
    callerIp(request, server, behindEdge)
  );
};
