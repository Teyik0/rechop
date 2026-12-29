import { toOpenAPISchema } from "@elysia/openapi";
import { publicApiUrl } from "@rechop/server/lib/env";
import type { AnyElysia } from "elysia";
import { Elysia } from "elysia";

import { inputsOf, portable } from "../modules/mcp/tools";
import { CATALOG_CACHE } from "../modules/stores/constants";
import { openToAll } from "./cors.plugin";

const JSON_TYPE = "application/json";
const PATH_PARAM = /:(?<name>\w+)/gu;
const TRAILING_SLASH = /\/$/u;

const INFO = {
  title: "Rechop: sell on your own website",
  version: "1",
  description:
    "The public routes of a store: no key, from a browser on any website or from a server. Amounts are in the smallest unit of the store's currency, such as cents. A refused call answers with a problem: code says why, detail explains it. A GET is kept for a minute, except what belongs to a customer. A customer has an account at one merchant: signing in answers a token for one store, sent back as Authorization: Bearer by the routes that name it, and never a cookie. Signing in and asking for a code work only from a page of the store, as the browser says in Origin: a site proven for it, or http://localhost. Past 300 calls in 10 seconds from one address, Cloudflare answers 429 for 10 seconds, with a page of its own and no code: a server that builds many pages reads lists rather than products one by one.",
};

const SESSION = "customerSession";
const SECURITY = {
  optional: [{}, { [SESSION]: [] }],
  required: [{ [SESSION]: [] }],
};
const DOCUMENTED = ["x-any-site", "x-customer", "x-own-site"];

const refused = {
  description: "The call was refused.",
  content: {
    "application/problem+json": {
      schema: {
        type: "object",
        properties: {
          status: { type: "integer" },
          title: { type: "string" },
          code: { type: "string" },
          detail: { type: "string" },
        },
        required: ["status", "title"],
      },
    },
  },
};

interface Operation {
  description?: string;
  operationId?: string;
  requestBody?: { content: Record<string, unknown>; required?: boolean };
  responses?: Record<string, unknown>;
}

const isDate = (branch: unknown) =>
  (branch as Record<string, unknown>)["~kind"] === "Date";

const withDates = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map(withDates);
  }
  if (!value || typeof value !== "object") {
    return value;
  }
  const { anyOf, ...schema } = value as { anyOf?: unknown };
  return Array.isArray(anyOf) && anyOf.some(isDate)
    ? { ...schema, type: "string", format: "date-time" }
    : Object.fromEntries(
        Object.entries(value).map(([key, child]) => [key, withDates(child)]),
      );
};

const documented = (schema: unknown) => portable(withDates(schema));

const parametersOf = (route: AnyElysia["routes"][number]) => {
  const parameters = inputsOf(route).flatMap(({ key, properties, required }) =>
    key === "body"
      ? []
      : Object.entries(properties).map(([name, schema]) => ({
          name,
          in: { params: "path", query: "query", headers: "header" }[key],
          required: required.includes(name),
          schema: documented(schema),
        })),
  );
  return [
    ...new Map(
      parameters.map((parameter) => [
        `${parameter.in} ${parameter.name}`,
        parameter,
      ]),
    ).values(),
  ];
};

const documentOf = (api: AnyElysia) => {
  const { paths } = toOpenAPISchema(api);
  const open = api.routes.filter(({ hooks }) => {
    const detail = hooks.detail as Record<string, unknown> | undefined;
    return !detail?.hide && DOCUMENTED.some((mark) => detail?.[mark]);
  });
  const operations: Record<string, Record<string, unknown>> = {};
  for (const route of open) {
    const path = route.path.replace(PATH_PARAM, "{$<name>}");
    const method = route.method.toLowerCase();
    const { description, operationId, requestBody, responses } = (
      paths[path] as Record<string, Operation>
    )[method] as Operation;
    const detail = route.hooks.detail as Record<string, unknown>;
    const served = path.replace(TRAILING_SLASH, "");
    operations[served] = {
      ...operations[served],
      [method]: {
        operationId,
        description: detail["x-public-description"] ?? description,
        parameters: parametersOf(route),
        security:
          SECURITY[
            (detail["x-public-customer"] ??
              detail["x-customer"]) as keyof typeof SECURITY
          ],
        ...(requestBody && {
          requestBody: {
            required: true,
            content: {
              [JSON_TYPE]: documented(requestBody.content[JSON_TYPE]),
            },
          },
        }),
        responses: {
          ...(documented(responses) as typeof responses),
          default: refused,
        },
      },
    };
  }
  return {
    openapi: "3.1.2",
    info: INFO,
    servers: [{ url: publicApiUrl }],
    paths: operations,
    components: {
      securitySchemes: {
        [SESSION]: {
          type: "http",
          scheme: "bearer",
          description:
            "The token of a customer signed in to this store (POST /stores/{storeId}/account/sessions).",
        },
      },
    },
  };
};

export const publicDocs = (api: AnyElysia) => {
  let document: ReturnType<typeof documentOf> | undefined;
  return new Elysia({ normalize: false, name: "public-docs" }).get(
    "/openapi/public",
    { detail: { hide: true } },
    ({ set }) => {
      openToAll(set.headers);
      set.headers["cache-control"] = CATALOG_CACHE;
      document ??= documentOf(api);
      return document;
    },
  );
};
