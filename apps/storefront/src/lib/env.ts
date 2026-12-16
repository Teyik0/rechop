import "@teyik0/furin/server-only";
import { t } from "elysia";
import { Value } from "typebox/value";

export const env = Value.Parse(
  t.Object({
    API_URL: t.String({ format: "uri", pattern: "[^/]$" }),
    API_SOCKETS: t.Optional(t.Array(t.String({ minLength: 1 }))),
    PROXY_SECRET: t.Optional(t.String({ minLength: 32 })),
    BEHIND_EDGE: t.Optional(t.Literal("1")),
    GOOGLE_MAPS_KEY: t.Optional(t.String({ minLength: 1 })),
  }),
  {
    API_URL: process.env.API_URL,
    API_SOCKETS: process.env.API_SOCKETS?.split(","),
    PROXY_SECRET: process.env.PROXY_SECRET,
    BEHIND_EDGE: process.env.BEHIND_EDGE,
    GOOGLE_MAPS_KEY: process.env.GOOGLE_MAPS_KEY || undefined,
  },
);
