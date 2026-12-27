import { requireMcpAuth } from "@better-auth/mcp";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { db, storeShop, withTenant } from "@rechop/server/lib/db";
import { authIssuer, env, mcpResourceUrl } from "@rechop/server/lib/env";
import { storeOfShopMcp } from "@rechop/server/lib/hosts";
import { SHOP_MCP_PATH } from "@rechop/server/lib/hosts/origins";
import { countUse, overLimit, usedOf } from "@rechop/server/lib/rate-limit";
import { MCP_SCOPES, SHOP_SCOPES } from "@rechop/server/lib/scopes";
import {
  auth,
  betterAuthPlugin,
  delegatedUsers,
  isActive,
  isVerifiedMember,
  onOrigin,
  requestOrigin,
} from "@rechop/server/plugins/auth.plugin";
import type { User } from "@rechop/server/plugins/auth.plugin";
import {
  chat,
  chatParamsFromRequestBody,
  maxIterations,
  mergeAgentTools,
  toolDefinition,
  toServerSentEventsResponse,
} from "@tanstack/ai";
import type { JSONSchema, ModelMessage, UIMessage } from "@tanstack/ai";
import { openaiCompatibleText } from "@tanstack/ai-openai/compatible";
import { DPOP_SIGNING_ALGORITHMS } from "better-auth/oauth2";
import { and, eq, getTableColumns, lt } from "drizzle-orm";
import type { AnyElysia } from "elysia";
import { Elysia } from "elysia";
import { log } from "evlog";
import { Value } from "typebox/value";

import { oauthConsentTable, userTable } from "../../../drizzle/schema";
import { t } from "../shared";
import { PLANS } from "../subscriptions/constants";
import { planOf } from "../subscriptions/helpers/plan";
import type * as SubscriptionModel from "../subscriptions/model";
import {
  MAX_CHAT_BYTES,
  MAX_CHAT_TURNS,
  RESUMES_PER_MESSAGE,
} from "./constants";
import {
  ChatFilesRefused,
  ChatHoldsBuyers,
  ChatLimitReached,
  ChatPhotosRefused,
  ChatTooLong,
} from "./errors";
import { attachedFiles, filesOf, MAX_FILES_CHARS } from "./files";
import {
  CHAT_INSTRUCTIONS,
  MCP_INSTRUCTIONS,
  openPageInstructions,
  shopMcpInstructions,
} from "./instructions";
import * as McpModel from "./model";
import { pageOf } from "./page";
import {
  base64Size,
  MAX_PHOTOS_CHARS,
  photoLabels,
  photosOf,
  takingPhotos,
  withPhotos,
} from "./photos";
import { questionsOf } from "./questions";
import { interfaceInstructions } from "./screens";
import { createMcpServer } from "./server";
import type { Audience } from "./tools";
import {
  isScopeSatisfied,
  keepingOmissions,
  portable,
  routeTools,
} from "./tools";
import { viewedPhotos, viewPhotos } from "./viewed-photos";
import { searchWeb } from "./web-search";

const ping = new TextEncoder().encode(": ping\n\n");

const withHeartbeat = (response: Response) => {
  let timer: Timer | undefined;
  const stop = () => clearInterval(timer);
  const body = response.body?.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      start(controller) {
        timer = setInterval(() => {
          try {
            controller.enqueue(ping);
          } catch {
            stop();
          }
        }, 5000);
      },
      flush: stop,
    }),
  );
  return new Response(body, response);
};

export const chatAgent = (api: AnyElysia) => {
  const tools = routeTools(api, "admin").filter(
    ({ returnsBuyer }) => !returnsBuyer,
  );

  return ({
    apiKey,
    language,
    organizationId,
    page,
    photos,
    threadId,
    user,
  }: {
    apiKey: string;
    language?: unknown;
    organizationId: string;
    page?: unknown;
    photos: File[];
    threadId: string;
    user: User;
  }) => ({
    adapter: openaiCompatibleText("deepseek-v4.1-flash", {
      apiKey,
      baseURL: "https://opencode.ai/inference/go/openai/v1",
      strictFallbackWarning: false,
      defaultHeaders: {
        "user-agent": "rechop/1.0",
        "x-opencode-session": threadId,
      },
    }),
    systemPrompts: [
      CHAT_INSTRUCTIONS,
      ...(Value.Check(McpModel.page, page)
        ? [openPageInstructions(pageOf(page))]
        : []),
      ...(Value.Check(McpModel.interfaceLanguage, language)
        ? [interfaceInstructions(language)]
        : []),
    ],
    agentLoopStrategy: maxIterations(MAX_CHAT_TURNS),
    threadId,
    middleware: [photoLabels, attachedFiles, viewedPhotos()],
    tools: [
      ...tools.map((tool) =>
        toolDefinition({
          name: tool.name,
          ...takingPhotos(tool, photos),
          needsApproval: tool.scope === "mcp:write",
        }).server(async (input) => {
          const response = await tool.call(
            withPhotos(input, photos) as typeof input,
            { agent: { id: threadId, via: "chat" }, organizationId, user },
          );
          const text = await response.text();
          if (!response.ok) {
            throw new Error(text);
          }
          return text;
        }),
      ),
      viewPhotos(),
      searchWeb(apiKey, organizationId),
      toolDefinition({
        name: "render_chart",
        description:
          "Draw a chart in the chat from values another tool returned. Use it when the user asks for a chart, or when a trend or a ranking of more than 5 values reads better as one than as a table.",
        inputSchema: McpModel.chart,
      }).server(async () => ({ rendered: true })),
    ],
  });
};

const readsBuyers = (api: AnyElysia) => {
  const withheld = new Set(
    routeTools(api, "admin")
      .filter(({ returnsBuyer }) => returnsBuyer)
      .map(({ name }) => name),
  );
  return (messages: (ModelMessage | UIMessage)[]) =>
    messages
      .flatMap((message) =>
        "parts" in message
          ? message.parts.map((part) => part.type === "tool-call" && part.name)
          : (message.toolCalls ?? []).map((call) => call.function.name),
      )
      .some((name) => name && withheld.has(name));
};

const MORE_MESSAGES = {
  FREE: ` Pro gives ${PLANS.PRO.messages} a day and Max ${PLANS.MAX.messages}: an owner changes the plan on Settings > Organization.`,
  PRO: ` Max gives ${PLANS.MAX.messages} a day: an owner changes the plan on Settings > Organization.`,
  MAX: "",
} satisfies Record<SubscriptionModel.plan, string>;

type ChatRun = Awaited<ReturnType<typeof chatParamsFromRequestBody>>;

const limitChat = async (
  organizationId: string,
  { messages: sent, resume }: Pick<ChatRun, "messages" | "resume">,
) => {
  const asked = `${organizationId}:${questionsOf(sent)}`;
  const resumes =
    Boolean(resume?.length) &&
    sent.at(-1)?.role !== "user" &&
    (await usedOf("chat:asked", asked)).used > 0;
  const plan = await withTenant(organizationId, planOf);
  const { messages } = PLANS[plan];
  const team = await (resumes
    ? overLimit(
        "chat:resume",
        organizationId,
        1,
        messages * RESUMES_PER_MESSAGE,
      )
    : overLimit("chat:organization", organizationId, 1, messages));
  if (team) {
    return new ChatLimitReached(
      `${
        resumes
          ? `The assistant has carried out ${team.max} approvals and filled forms for your team today, its limit.`
          : `Your team has sent its ${team.max} assistant messages for today.`
      }${MORE_MESSAGES[plan]}`,
      {
        reached: resumes ? "APPROVALS" : "MESSAGES",
        plan,
        resetAt: team.resetAt,
      },
    );
  }
  if (!resumes) {
    await countUse("chat:asked", asked);
  }
  const everyone = await overLimit("chat:platform");
  return (
    everyone &&
    new ChatLimitReached(
      "The assistant has reached its daily limit for all merchants.",
      { reached: "PLATFORM", plan, resetAt: everyone.resetAt },
    )
  );
};

interface Shop {
  origin?: string;
  storeId?: string;
  storeName?: string;
}

const SERVERS = {
  admin: {
    path: "/mcp",
    served: (resource: string): Shop | undefined =>
      resource === mcpResourceUrl ? {} : undefined,
    readScope: "mcp:read",
    scopes: MCP_SCOPES,
    instructions: (_served: Shop) => MCP_INSTRUCTIONS,
    organizationOf: (claims: Record<string, unknown>) =>
      typeof claims.org === "string" ? claims.org : null,
    allows: (user: User, organizationId: string | null) =>
      isVerifiedMember(user.id, organizationId),
    delegate: (user: User) => user,
  },
  shop: {
    path: SHOP_MCP_PATH,
    served: async (resource: string) => {
      const store = await storeOfShopMcp(resource);
      const shop = store && (await storeShop(store.id));
      return (
        shop && {
          storeId: store.id,
          storeName: shop.name,
          origin: new URL(resource).origin,
        }
      );
    },
    readScope: "shop:read",
    scopes: SHOP_SCOPES,
    instructions: ({ storeName = "" }: Shop) => shopMcpInstructions(storeName),
    organizationOf: () => null,
    allows: async (user: User) => isActive(user),
    delegate: (user: User): User => ({ ...user, role: "user" }),
  },
} satisfies Record<Audience, unknown>;

interface Served extends Shop {
  resource: string;
}

const servedResource = async (
  request: Request,
  { path, served }: (typeof SERVERS)[Audience],
): Promise<Served | undefined> => {
  const resource = new URL(path, await requestOrigin(request)).href;
  const store = await served(resource);
  return store && { resource, ...store };
};

const protectedMcp = (api: AnyElysia, audience: Audience) => {
  const { readScope, instructions, organizationOf, allows, delegate } =
    SERVERS[audience];
  const tools = routeTools(api, audience);
  const instructed = new WeakMap<Request, string>();
  const handler = createMcpHandler(
    ({ requestInfo }) => {
      const delegation = requestInfo && delegatedUsers.get(requestInfo);
      const guide = requestInfo && instructed.get(requestInfo);
      if (!(delegation && guide)) {
        throw new Error("MCP request without a delegated user");
      }
      return createMcpServer(tools, delegation, guide);
    },
    { legacy: "reject", onerror: (error) => log.error(error) },
  );

  return async (call: Request, served: Served) => {
    const { resource, origin, storeId } = served;
    const context = await auth.$context;
    return await requireMcpAuth(
      {
        options: auth.options,
        $context: Promise.resolve({
          ...context,
          baseURL: authIssuer(resource),
        }),
      },
      async (request, claims) => {
        const clientId = String(claims.azp);
        const organizationId = organizationOf(claims);
        const [user] = await db
          .select(getTableColumns(userTable))
          .from(userTable)
          .innerJoin(
            oauthConsentTable,
            and(
              eq(oauthConsentTable.userId, userTable.id),
              eq(oauthConsentTable.clientId, clientId),
              organizationId
                ? eq(oauthConsentTable.referenceId, organizationId)
                : undefined,
              lt(
                oauthConsentTable.createdAt,
                new Date((Number(claims.iat) + 1) * 1000),
              ),
            ),
          )
          .where(eq(userTable.id, String(claims.sub)))
          .limit(1);

        if (!(user && (await allows(user, organizationId)))) {
          return Response.json(
            {
              jsonrpc: "2.0",
              id: null,
              error: { code: -32_001, message: "Forbidden" },
            },
            { status: 403 },
          );
        }

        delegatedUsers.set(request, {
          agent: { id: clientId, via: "mcp" },
          ...(organizationId && { organizationId }),
          ...(storeId && { origin, storeId }),
          user: delegate(user),
        });
        instructed.set(request, instructions(served));
        return await handler.fetch(request, {
          authInfo: {
            token: "",
            clientId,
            scopes: String(claims.scope ?? "")
              .split(" ")
              .filter(Boolean),
            expiresAt: Number(claims.exp),
            resource: new URL(resource),
          },
        });
      },
      {
        resource,
        requiredScopes: [readScope],
        challengeScopes: [readScope],
        isScopeSatisfied,
      },
    )(new Request(onOrigin(call.url, await requestOrigin(call)), call));
  };
};

const resourceMetadata = async (
  request: Request,
  server: (typeof SERVERS)[Audience],
) => {
  const served = await servedResource(request, server);
  const resource = served?.resource;
  return (
    resource && {
      resource,
      authorization_servers: [authIssuer(resource)],
      bearer_methods_supported: ["header"],
      dpop_signing_alg_values_supported: [...DPOP_SIGNING_ALGORITHMS],
      scopes_supported: server.scopes,
    }
  );
};

export const aiRouter = (api: AnyElysia) => {
  const agent = chatAgent(api);
  const holdsBuyers = readsBuyers(api);
  const fetchMcp = protectedMcp(api, "admin");
  const fetchShopMcp = protectedMcp(api, "shop");

  return new Elysia({ normalize: false, name: "ai" })
    .use(betterAuthPlugin)
    .post(
      "/mcp",
      { parse: "none", detail: { hide: true } },
      async ({ request, problem }) => {
        const served = await servedResource(request, SERVERS.admin);
        return served ? fetchMcp(request, served) : problem(404);
      },
    )
    .post(
      "/shop/mcp",
      { parse: "none", detail: { hide: true } },
      async ({ request, problem }) => {
        const served = await servedResource(request, SERVERS.shop);
        return served ? fetchShopMcp(request, served) : problem(404);
      },
    )
    .get(
      "/.well-known/oauth-protected-resource/mcp",
      { detail: { hide: true } },
      async ({ request, problem }) =>
        (await resourceMetadata(request, SERVERS.admin)) ?? problem(404),
    )
    .get(
      "/.well-known/oauth-protected-resource/shop/mcp",
      { detail: { hide: true } },
      async ({ request, problem }) =>
        (await resourceMetadata(request, SERVERS.shop)) ?? problem(404),
    )
    .post(
      "/chat",
      {
        member: "session",
        body: t.Object(
          { threadId: t.String({ minLength: 1 }) },
          { additionalProperties: true },
        ),
      },
      async ({ body, organizationId, user, problem }) => {
        const bytes = Buffer.byteLength(JSON.stringify(body));
        if (bytes > MAX_CHAT_BYTES + MAX_PHOTOS_CHARS + MAX_FILES_CHARS) {
          return new ChatTooLong();
        }
        let run: ChatRun;
        try {
          run = await chatParamsFromRequestBody(body);
        } catch (error) {
          return problem(400, {
            code: "INVALID_CHAT_RUN",
            detail: String(error),
          });
        }
        const photos = photosOf(run.messages);
        if (photos instanceof ChatPhotosRefused) {
          return photos;
        }
        const files = filesOf(run.messages);
        if (files instanceof ChatFilesRefused) {
          return files;
        }
        const attached = base64Size([
          ...photos.map(({ size }) => size),
          ...files.map(({ bytes: size }) => size),
        ]);
        if (bytes - attached > MAX_CHAT_BYTES) {
          return new ChatTooLong();
        }
        if (holdsBuyers(run.messages)) {
          return new ChatHoldsBuyers();
        }
        if (!env.AI_API_KEY) {
          return problem(503, {
            code: "MISSING_AI_API_KEY",
            detail: "AI_API_KEY is not configured",
          });
        }
        const limited = await limitChat(organizationId, run);
        if (limited) {
          return limited;
        }
        const options = agent({
          apiKey: env.AI_API_KEY,
          language: run.forwardedProps.language,
          organizationId,
          page: run.forwardedProps.page,
          photos,
          threadId: run.threadId,
          user,
        });
        return withHeartbeat(
          toServerSentEventsResponse(
            chat({
              ...options,
              messages: run.messages,
              runId: run.runId,
              parentRunId: run.parentRunId,
              resume: run.resume,
              state: run.state,
              tools: mergeAgentTools(
                options.tools,
                run.tools.map((tool) => ({
                  ...tool,
                  parameters: keepingOmissions(
                    portable(tool.parameters) as Record<string, unknown>,
                  ) as JSONSchema,
                })),
              ),
            }),
          ),
        );
      },
    );
};
