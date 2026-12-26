import "@rechop/server/lib/observability/evlog";

import { getCurrentSpan } from "@elysia/opentelemetry";
import { env } from "@rechop/server/lib/env";
import { DrizzleQueryError } from "drizzle-orm";
import { Elysia, ParseError } from "elysia";
import type { FrameworkRequestHandle } from "evlog/toolkit";
import {
  bindStreamingResponseLifecycle,
  defineFrameworkIntegration,
  shouldDeferEmitForResponse,
} from "evlog/toolkit";
import { createLoggerStorage } from "evlog/toolkit/storage";

const { storage, useLogger } = createLoggerStorage(
  "request. Make sure loggerPlugin is used by the app.",
  "rechop:logger",
);
export { useLogger };

const integration = defineFrameworkIntegration<Request>({
  name: "rechop-elysia",
  extractRequest: ({ method, url, headers }) => ({
    method,
    path: new URL(url).pathname,
    headers,
  }),
  attachLogger: () => undefined,
  storage,
});

const REFUSED_UNREAD = new Set([413, 429]);
const UNLOGGED_BODY =
  /^\/(?:carrier-account|chat|stores\/[^/]+\/(?:checkout|relay-points|withdrawals))\/*$/u;

const requests = new WeakMap<Request, FrameworkRequestHandle>();

export const loggerPlugin = new Elysia({ normalize: false, name: "logger" })
  .wrap((fetch) => (request, ...rest) => {
    const handle = integration.start(request);
    requests.set(request, handle);
    return handle.runWith(() => fetch(request, ...rest));
  })
  .derive("global", () => {
    const log = useLogger();
    const span = getCurrentSpan()?.spanContext();
    log.set({ traceId: span?.traceId, spanId: span?.spanId });
    return { log };
  })
  .onError("global", ({ error }) => {
    if (error instanceof ParseError) {
      useLogger().error("The body of the request could not be parsed");
      return;
    }
    // DrizzleQueryError's own message contains the SQL and its params
    const cause = error instanceof DrizzleQueryError ? error.cause : error;
    useLogger().error(cause instanceof Error ? cause : String(cause));
  })
  .mapResponse("global", ({ request, responseValue }) => {
    const handle = requests.get(request);
    const streaming =
      responseValue instanceof Response &&
      shouldDeferEmitForResponse(responseValue);
    if (!(handle && streaming)) {
      return;
    }
    requests.delete(request);
    return bindStreamingResponseLifecycle(
      responseValue,
      async ({ status, error }) => {
        if (request.signal.aborted && status < 500) {
          handle.logger.setLevel("warn");
          await handle.finish({ status: 499 });
          return;
        }
        await handle.finish({ status, error });
      },
    );
  })
  .onAfterResponse(
    "global",
    ({ body, defer, path, request, responseValue, set }) => {
      const handle = requests.get(request);
      if (!handle) {
        return;
      }
      const { status } =
        responseValue instanceof Response ? responseValue : set;
      const sent = Number(status ?? 200);
      const code = request.signal.aborted && sent < 500 ? 499 : sent;

      if (
        !UNLOGGED_BODY.test(path) &&
        ((code >= 400 && !REFUSED_UNREAD.has(code)) ||
          env.NODE_ENV === "development")
      ) {
        handle.logger.set({ body });
      }
      if (code >= 400) {
        handle.logger.setLevel(code >= 500 ? "error" : "warn");
      }
      // Deferred so that route afterResponse hooks can still write to the log
      defer(async () => {
        await handle.finish({ status: code });
      });
    },
  );
