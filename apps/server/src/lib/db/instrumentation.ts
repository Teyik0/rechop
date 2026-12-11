import { SpanKind, SpanStatusCode, trace } from "@opentelemetry/api";
import {
  meter,
  SERVICE_NAME,
} from "@spice-world/server/lib/observability/telemetry";
import { SQL } from "bun";

const tracer = trace.getTracer(SERVICE_NAME);

const duration = meter.createHistogram("db.client.operation.duration", {
  unit: "s",
  description: "Duration of Postgres queries",
  advice: {
    explicitBucketBoundaries: [
      0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10,
    ],
  },
});

const FIRST_WORD = /^\s*(?<operation>\S+)/u;
const AWAITS = new Set<PropertyKey>(["then", "catch", "finally"]);

const operationOf = (text: string) =>
  FIRST_WORD.exec(text)?.groups?.operation?.toUpperCase() ?? "UNKNOWN";

const errorTypeOf = (error: unknown) =>
  error instanceof SQL.PostgresError ? error.code : "unexpected";

function observe<Q extends PromiseLike<unknown>>(query: Q, text: string): Q {
  const attributes = {
    "db.system.name": "postgresql",
    "db.operation.name": operationOf(text),
  };
  const span = tracer.startSpan(attributes["db.operation.name"], {
    kind: SpanKind.CLIENT,
    attributes: { ...attributes, "db.query.text": text },
  });
  const start = performance.now();
  const end = (errorType?: string) => {
    duration.record((performance.now() - start) / 1000, {
      ...attributes,
      ...(errorType && { "error.type": errorType }),
    });
    if (errorType) {
      span.setStatus({ code: SpanStatusCode.ERROR, message: errorType });
    }
    span.end();
  };
  const settle = async () => {
    try {
      await query;
      end();
    } catch (error) {
      end(errorTypeOf(error));
    }
  };
  settle();
  return query;
}

function observedOnAwait<Q extends PromiseLike<unknown>>(
  query: Q,
  text: string,
): Q {
  let observed = false;
  return new Proxy(query, {
    get(target, key) {
      const value = Reflect.get(target, key, target);
      if (key === "values" && typeof value === "function") {
        return () => {
          observed = true;
          return observe(value.call(target), text);
        };
      }
      if (AWAITS.has(key) && !observed) {
        observed = true;
        observe(target, text);
      }
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

export function instrument(client: SQL): SQL {
  return new Proxy(client, {
    get(target, key) {
      const value = Reflect.get(target, key, target);
      if (key === "unsafe") {
        return (text: string, params?: unknown[]) =>
          observedOnAwait(target.unsafe(text, params), text);
      }
      if (key === "begin" || key === "savepoint") {
        return (run: (tx: SQL) => unknown) =>
          (value as (run: (tx: SQL) => unknown) => unknown).call(
            target,
            (tx: SQL) => run(instrument(tx)),
          );
      }
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}
