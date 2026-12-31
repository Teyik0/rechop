import { requireMcpAuth } from "@better-auth/mcp";
import {
  createMcpHandler,
  DEFAULT_MAX_REQUEST_BODY_SIZE,
} from "@modelcontextprotocol/server";
import type { AuthInfo } from "@modelcontextprotocol/server";
import { db, storeShop, withTenant } from "@rechop/server/lib/db";
import { authIssuer, env, mcpResourceUrl } from "@rechop/server/lib/env";
import { storeOfShopMcp } from "@rechop/server/lib/hosts";
import { SHOP_MCP_PATH } from "@rechop/server/lib/hosts/origins";
import { networkOf } from "@rechop/server/lib/network";
import { countUse, overLimit, usedOf } from "@rechop/server/lib/rate-limit";
import { MCP_SCOPES } from "@rechop/server/lib/scopes";
import { SHOP_AGENT, shopperIp } from "@rechop/server/lib/shopper-ip";
import {
  auth,
  betterAuthPlugin,
  delegatedUsers,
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
  MAX_MCP_BATCH,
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
import type { ShopCall } from "./tools";
import {
  isScopeSatisfied,
  keepingOmissions,
  portable,
  routeTools,
  shopTools,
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
  const tools = routeTools(api).filter(({ returnsBuyer }) => !returnsBuyer);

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
    routeTools(api)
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

const servedMcp = async (request: Request) => {
  const resource = new URL("/mcp", await requestOrigin(request)).href;
  return resource === mcpResourceUrl ? resource : undefined;
};

const protectedMcp = (api: AnyElysia) => {
  const tools = routeTools(api);
  const handler = createMcpHandler(
    ({ requestInfo }) => {
      const delegation = requestInfo && delegatedUsers.get(requestInfo);
      if (!delegation) {
        throw new Error("MCP request without a delegated user");
      }
      return createMcpServer(tools, delegation, MCP_INSTRUCTIONS);
    },
    { legacy: "reject", onerror: (error) => log.error(error) },
  );

  return async (call: Request, resource: string) => {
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
        const organizationId =
          typeof claims.org === "string" ? claims.org : null;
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

        if (!(user && (await isVerifiedMember(user.id, organizationId)))) {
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
          user,
        });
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
        requiredScopes: ["mcp:read"],
        challengeScopes: ["mcp:read"],
        isScopeSatisfied,
      },
    )(new Request(onOrigin(call.url, await requestOrigin(call)), call));
  };
};

const servedShop = async (request: Request) => {
  const resource = new URL(SHOP_MCP_PATH, await requestOrigin(request)).href;
  const store = await storeOfShopMcp(resource);
  const shop = store && (await storeShop(store.id));
  return (
    shop && {
      origin: new URL(resource).origin,
      storeId: store.id,
      storeName: shop.name,
    }
  );
};

const bodyOf = async (call: Request): Promise<unknown> => {
  const stream = call.method === "POST" ? call.clone().body : null;
  if (
    !stream ||
    Number(call.headers.get("content-length")) > DEFAULT_MAX_REQUEST_BODY_SIZE
  ) {
    return null;
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of stream) {
    size += chunk.byteLength;
    if (size > DEFAULT_MAX_REQUEST_BODY_SIZE) {
      return null;
    }
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return null;
  }
};

const extraMessagesIn = async (call: Request) => {
  const sent = await bodyOf(call);
  return Array.isArray(sent) ? Math.min(MAX_MCP_BATCH, sent.length) - 1 : 0;
};

const openMcp = (api: AnyElysia) => {
  const tools = shopTools(api);
  const served = new WeakMap<AuthInfo, { caller: ShopCall; guide: string }>();
  const handler = createMcpHandler(
    ({ authInfo }) => {
      const shop = authInfo && served.get(authInfo);
      if (!shop) {
        throw new Error("Shop MCP request without its store");
      }
      return createMcpServer(tools, shop.caller, shop.guide);
    },
    { onerror: (error) => log.error(error) },
  );

  return async (
    call: Request,
    { ip, origin, storeId, storeName }: ShopCall & { storeName: string },
  ) => {
    const network = `${storeId}:${ip ? networkOf(ip) : ""}`;
    let limited = await overLimit("shop-mcp:network", network);
    const extra = limited ? 0 : await extraMessagesIn(call);
    if (extra > 0) {
      limited = await overLimit("shop-mcp:network", network, extra);
    }
    if (limited) {
      return Response.json(
        {
          jsonrpc: "2.0",
          id: null,
          error: {
            code: -32_000,
            message: `This network reached the ${limited.max} calls it may make to this shop in 10 minutes: try again later.`,
            data: { code: "SHOP_MCP_LIMIT_REACHED", resetAt: limited.resetAt },
          },
        },
        {
          status: 429,
          headers: {
            "retry-after": String(
              Math.max(
                1,
                Math.ceil((limited.resetAt.getTime() - Date.now()) / 1000),
              ),
            ),
          },
        },
      );
    }
    const anonymous: AuthInfo = { token: "", clientId: SHOP_AGENT, scopes: [] };
    served.set(anonymous, {
      caller: { ip, origin, storeId },
      guide: shopMcpInstructions(storeName),
    });
    return await handler.fetch(new Request(onOrigin(call.url, origin), call), {
      authInfo: anonymous,
    });
  };
};

const resourceMetadata = (resource: string) => ({
  resource,
  authorization_servers: [authIssuer(resource)],
  bearer_methods_supported: ["header"],
  dpop_signing_alg_values_supported: [...DPOP_SIGNING_ALGORITHMS],
  scopes_supported: MCP_SCOPES,
});

export const aiRouter = (api: AnyElysia) => {
  const agent = chatAgent(api);
  const holdsBuyers = readsBuyers(api);
  const fetchMcp = protectedMcp(api);
  const fetchShopMcp = openMcp(api);

  return new Elysia({ normalize: false, name: "ai" })
    .use(betterAuthPlugin)
    .post(
      "/mcp",
      { parse: "none", detail: { hide: true } },
      async ({ request, problem }) => {
        const resource = await servedMcp(request);
        return resource ? fetchMcp(request, resource) : problem(404);
      },
    )
    .all(
      SHOP_MCP_PATH,
      { parse: "none", detail: { hide: true } },
      async ({ request, problem, server }) => {
        const shop = await servedShop(request);
        return shop
          ? fetchShopMcp(request, {
              ...shop,
              ip: shopperIp(
                request,
                server,
                env.PROXY_SECRET,
                env.BEHIND_EDGE === "1",
              ),
            })
          : problem(404);
      },
    )
    .get(
      "/.well-known/oauth-protected-resource/mcp",
      { detail: { hide: true } },
      async ({ request, problem }) => {
        const resource = await servedMcp(request);
        return resource ? resourceMetadata(resource) : problem(404);
      },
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
