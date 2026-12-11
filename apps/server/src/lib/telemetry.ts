import { metrics } from "@opentelemetry/api";
import { OTLPMetricExporter } from "@opentelemetry/exporter-metrics-otlp-proto";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-proto";
import { resourceFromAttributes } from "@opentelemetry/resources";
import {
  MeterProvider,
  PeriodicExportingMetricReader,
} from "@opentelemetry/sdk-metrics";
import {
  BatchSpanProcessor,
  NodeTracerProvider,
} from "@opentelemetry/sdk-trace-node";
import {
  deployed,
  deploymentEnvironment,
  env,
} from "@spice-world/server/lib/env";

export const SERVICE_NAME = "spice-world-server";

const resource = resourceFromAttributes({
  "service.name": SERVICE_NAME,
  "deployment.environment.name": deploymentEnvironment,
});

const authorization = `Bearer ${env.AXIOM_TOKEN}`;

const exporting = deployed && Boolean(env.AXIOM_TOKEN);

const tracerProvider = new NodeTracerProvider({
  resource,
  spanProcessors: exporting
    ? [
        new BatchSpanProcessor(
          new OTLPTraceExporter({
            url: "https://api.axiom.co/v1/traces",
            headers: {
              Authorization: authorization,
              "X-Axiom-Dataset": "spice-world-traces",
            },
          }),
        ),
      ]
    : [],
});
tracerProvider.register();

const meterProvider = new MeterProvider({
  resource,
  readers: exporting
    ? [
        new PeriodicExportingMetricReader({
          exporter: new OTLPMetricExporter({
            url: "https://api.axiom.co/v1/metrics",
            headers: {
              Authorization: authorization,
              "X-Axiom-Metrics-Dataset": "spice-world-metrics",
            },
          }),
          exportIntervalMillis: 10_000,
        }),
      ]
    : [],
});
metrics.setGlobalMeterProvider(meterProvider);

export const meter = metrics.getMeter(SERVICE_NAME);

process.once("SIGTERM", () =>
  Promise.all([tracerProvider.shutdown(), meterProvider.shutdown()]),
);
