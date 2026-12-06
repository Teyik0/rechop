import { createHash, timingSafeEqual } from "node:crypto";

import type { IpServer } from "@spice-world/server/client";
import {
  callerIp,
  PROXY_SECRET_HEADER,
  SHOPPER_IP_HEADER,
} from "@spice-world/server/client";

const digest = (value: string) => createHash("sha256").update(value).digest();

export const fromProxy = (request: Request, secret: string | undefined) => {
  const sent = request.headers.get(PROXY_SECRET_HEADER);
  return Boolean(
    secret && sent && timingSafeEqual(digest(sent), digest(secret)),
  );
};

export const shopperIp = (
  request: Request,
  server: IpServer | null | undefined,
  secret: string | undefined,
  behindEdge: boolean,
) =>
  (fromProxy(request, secret)
    ? request.headers.get(SHOPPER_IP_HEADER)
    : undefined) ?? callerIp(request, server, behindEdge);
