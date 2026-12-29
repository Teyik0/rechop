import type { Brand } from "@rechop/emails/src/_components/brand";
import { languageOf, PLATFORM } from "@rechop/emails/src/_components/brand";
import { PUBLIC_ORIGIN_HEADER } from "@rechop/server/client";

import { env } from "./env";
import { isTrustedOrigin } from "./hosts";
import { fromProxy } from "./shopper-ip";

export const publicOrigin = async (request?: Request) => {
  const origin = request?.headers.get(PUBLIC_ORIGIN_HEADER);
  return request &&
    origin &&
    (!env.PROXY_SECRET || fromProxy(request, env.PROXY_SECRET)) &&
    (await isTrustedOrigin(origin))
    ? origin
    : undefined;
};

export const brandOf = (request?: Request): Brand => ({
  language: languageOf(request?.headers.get("accept-language")),
  name: PLATFORM,
});

export const sender = (name: string) => `"${name}" <noreply@rechop.app>`;
