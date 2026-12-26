import "@teyik0/furin/server-only";
import { t } from "elysia";
import { Value } from "typebox/value";

export const env = Value.Parse(
  t.Refine(
    t.Object({
      API_URL: t.String({ format: "uri", pattern: "[^/]$" }),
      API_SOCKETS: t.Optional(t.Array(t.String({ pattern: "^\\S+$" }))),
      PROXY_SECRET: t.Optional(t.String({ minLength: 32 })),
      BEHIND_EDGE: t.Optional(t.Literal("1")),
      DASHBOARD_URL: t.Optional(t.String({ format: "uri" })),
      FRENCH_UI: t.Optional(t.Literal("1")),
    }),
    ({ API_SOCKETS, PROXY_SECRET }) => !API_SOCKETS || Boolean(PROXY_SECRET),
    () => "PROXY_SECRET is required with API_SOCKETS",
  ),
  {
    API_URL: process.env.API_URL,
    API_SOCKETS: process.env.API_SOCKETS?.split(","),
    PROXY_SECRET: process.env.PROXY_SECRET,
    BEHIND_EDGE: process.env.BEHIND_EDGE,
    DASHBOARD_URL: process.env.DASHBOARD_URL,
    FRENCH_UI: process.env.FRENCH_UI,
  },
);
