import { t } from "elysia";
import { Value } from "typebox/value";

const envSchema = t.Object({
  DASHBOARD_HOST: t.String({ minLength: 1 }),
  STOREFRONT_HOST: t.String({ minLength: 1 }),
  SOCKET_PATH: t.String({ minLength: 1 }),
  API_SOCKET: t.String({ minLength: 1 }),
});

export const env = Value.Parse(envSchema, {
  DASHBOARD_HOST: process.env.DASHBOARD_HOST,
  STOREFRONT_HOST: process.env.STOREFRONT_HOST,
  SOCKET_PATH: process.env.SOCKET_PATH,
  API_SOCKET: process.env.API_SOCKET,
});
