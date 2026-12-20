import type { Brand } from "@rechop/emails/src/_components/brand";
import { languageOf, PLATFORM } from "@rechop/emails/src/_components/brand";
import { PUBLIC_ORIGIN_HEADER } from "@rechop/server/client";

import { storeShop } from "./db";
import { env } from "./env";
import { isTrustedOrigin, storeOfOrigin } from "./hosts";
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

export async function brandOf(request?: Request): Promise<Brand> {
  const store = await storeOfOrigin(await publicOrigin(request));
  const shop = store && (await storeShop(store.id));
  return {
    language: languageOf(request?.headers.get("accept-language")),
    name: shop?.name ?? PLATFORM,
  };
}

export const sender = (name: string) =>
  `"${name.replace(/["\\<>\r\n]/gu, "").trim() || PLATFORM}" <noreply@rechop.app>`;
