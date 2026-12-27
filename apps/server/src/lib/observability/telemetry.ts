import { opentelemetry } from "@elysia/opentelemetry";
import { metrics as api } from "@opentelemetry/api";
import { OTLPMetricExporter } from "@opentelemetry/exporter-metrics-otlp-proto";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-proto";
import { metrics, resources, tracing } from "@opentelemetry/sdk-node";
import { deployed, env } from "@rechop/server/lib/env";

export const SERVICE_NAME = "rechop-api";

const authorization = `Bearer ${env.AXIOM_TOKEN}`;
const exporting = deployed && Boolean(env.AXIOM_TOKEN);

const spanProcessor = exporting
  ? new tracing.BatchSpanProcessor(
      new OTLPTraceExporter({
        url: "https://api.axiom.co/v1/traces",
        headers: {
          Authorization: authorization,
          "X-Axiom-Dataset": "rechop-traces",
        },
      }),
    )
  : undefined;

const metricReader = exporting
  ? new metrics.PeriodicExportingMetricReader({
      exporter: new OTLPMetricExporter({
        url: "https://api.axiom.co/v1/metrics",
        headers: {
          Authorization: authorization,
          "X-Axiom-Metrics-Dataset": "rechop-metrics",
        },
      }),
      exportIntervalMillis: 10_000,
    })
  : undefined;

export const instrumentation = opentelemetry({
  serviceName: SERVICE_NAME,
  autoDetectResources: false,
  resource: resources.resourceFromAttributes({
    "deployment.environment.name": env.NODE_ENV,
  }),
  spanProcessors: spanProcessor ? [spanProcessor] : [],
  metricReader,
  spanUrlRedaction: { sensitiveQueryParams: ["proof", "attempt", "state"] },
});

export const meter = api.getMeter(SERVICE_NAME);

export const stopTelemetry = () =>
  Promise.allSettled([spanProcessor?.shutdown(), metricReader?.shutdown()]);
