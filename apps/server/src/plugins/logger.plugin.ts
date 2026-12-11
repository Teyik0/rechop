import "@spice-world/server/lib/evlog";

import { getCurrentSpan } from "@elysia/opentelemetry";
import { env } from "@spice-world/server/lib/env";
import { meter } from "@spice-world/server/lib/telemetry";
import { DrizzleQueryError } from "drizzle-orm";
import { Elysia } from "elysia";
import type { FrameworkRequestHandle } from "evlog/toolkit";
import {
  bindStreamingResponseLifecycle,
  defineFrameworkIntegration,
  shouldDeferEmitForResponse,
} from "evlog/toolkit";
import { createLoggerStorage } from "evlog/toolkit/storage";

const { storage, useLogger } = createLoggerStorage(
  "request. Make sure loggerPlugin is used by the app.",
  "spice-world:logger",
);
export { useLogger };

const integration = defineFrameworkIntegration<Request>({
  name: "spice-world-elysia",
  extractRequest: ({ method, url, headers }) => ({
    method,
    path: new URL(url).pathname,
    headers,
  }),
  attachLogger: () => undefined,
  storage,
});

const requests = new WeakMap<Request, FrameworkRequestHandle>();
const starts = new WeakMap<Request, number>();

const requestDuration = meter.createHistogram("http.server.request.duration", {
  unit: "s",
  description: "Duration of HTTP server requests",
  advice: {
    explicitBucketBoundaries: [
      0.005, 0.01, 0.025, 0.05, 0.075, 0.1, 0.25, 0.5, 0.75, 1, 2.5, 5, 7.5, 10,
    ],
  },
});

export const loggerPlugin = new Elysia({ normalize: false, name: "logger" })
  .wrap((fetch) => (request, ...rest) => {
    const handle = integration.start(request);
    requests.set(request, handle);
    starts.set(request, performance.now());
    return handle.runWith(() => fetch(request, ...rest));
  })
  .derive("global", () => {
    const log = useLogger();
    const span = getCurrentSpan()?.spanContext();
    log.set({ traceId: span?.traceId, spanId: span?.spanId });
    return { log };
  })
  .onError("global", ({ error }) => {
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
    ({ body, defer, request, responseValue, route, set }) => {
      const handle = requests.get(request);
      if (!handle) {
        return;
      }
      const { status } =
        responseValue instanceof Response ? responseValue : set;
      const sent = Number(status ?? 200);
      const code = request.signal.aborted && sent < 500 ? 499 : sent;

      const start = starts.get(request);
      if (start !== undefined) {
        requestDuration.record((performance.now() - start) / 1000, {
          "http.request.method": request.method,
          "http.route": route,
          "http.response.status_code": code,
        });
      }

      if (code >= 400 || env.NODE_ENV === "development") {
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
