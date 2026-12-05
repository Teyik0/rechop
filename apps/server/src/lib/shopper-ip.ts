import { createHash, timingSafeEqual } from "node:crypto";

import {
  PROXY_SECRET_HEADER,
  SHOPPER_IP_HEADER,
} from "@spice-world/server/client";

const digest = (value: string) => createHash("sha256").update(value).digest();

export const shopperIp = (headers: Headers, secret: string | undefined) => {
  const sent = headers.get(PROXY_SECRET_HEADER);
  return secret && sent && timingSafeEqual(digest(sent), digest(secret))
    ? (headers.get(SHOPPER_IP_HEADER) ?? undefined)
    : undefined;
};
