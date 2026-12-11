import { opentelemetry } from "@elysia/opentelemetry";
import { metrics as api } from "@opentelemetry/api";
import { OTLPMetricExporter } from "@opentelemetry/exporter-metrics-otlp-proto";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-proto";
import { metrics, resources, tracing } from "@opentelemetry/sdk-node";
import {
  deployed,
  deploymentEnvironment,
  env,
} from "@spice-world/server/lib/env";

export const SERVICE_NAME = "spice-world-server";

const authorization = `Bearer ${env.AXIOM_TOKEN}`;
const exporting = deployed && Boolean(env.AXIOM_TOKEN);

const spanProcessor = exporting
  ? new tracing.BatchSpanProcessor(
      new OTLPTraceExporter({
        url: "https://api.axiom.co/v1/traces",
        headers: {
          Authorization: authorization,
          "X-Axiom-Dataset": "spice-world-traces",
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
          "X-Axiom-Metrics-Dataset": "spice-world-metrics",
        },
      }),
      exportIntervalMillis: 10_000,
    })
  : undefined;

export const instrumentation = opentelemetry({
  serviceName: SERVICE_NAME,
  autoDetectResources: false,
  resource: resources.resourceFromAttributes({
    "deployment.environment.name": deploymentEnvironment,
  }),
  spanProcessors: spanProcessor ? [spanProcessor] : [],
  metricReader,
});

export const meter = api.getMeter(SERVICE_NAME);

process.once("SIGTERM", async () => {
  await Promise.all([spanProcessor?.shutdown(), metricReader?.shutdown()]);
  process.exit(0);
});
