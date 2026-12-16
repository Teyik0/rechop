import type { FurinSiteOptions } from "@teyik0/furin";

export const shopSite = {
  key: (host) => host.toLowerCase(),
} satisfies FurinSiteOptions;
