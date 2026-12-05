import "@teyik0/furin/server-only";
import { t } from "elysia";
import { Value } from "typebox/value";

export const env = Value.Parse(
  t.Object({
    API_URL: t.String({ format: "uri", pattern: "[^/]$" }),
    PROXY_SECRET: t.Optional(t.String({ minLength: 32 })),
    VERCEL: t.Optional(t.String()),
  }),
  {
    API_URL: process.env.API_URL,
    PROXY_SECRET: process.env.PROXY_SECRET,
    VERCEL: process.env.VERCEL,
  },
);
