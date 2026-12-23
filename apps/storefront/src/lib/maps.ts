import { createIsomorphicFn } from "@teyik0/furin";

import { env } from "./env";

export const readMapsKey = createIsomorphicFn()
  .server(() => env.GOOGLE_MAPS_KEY ?? null)
  .client(() => null);
