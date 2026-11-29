import "@teyik0/furin/server-only";
import { createApiClient } from "@spice-world/server/client";

import { env } from "./env";

export const api = createApiClient(env.API_URL);
