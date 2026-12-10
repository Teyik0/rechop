import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-proto";
import { resourceFromAttributes } from "@opentelemetry/resources";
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

const provider = new NodeTracerProvider({
  resource: resourceFromAttributes({
    "service.name": SERVICE_NAME,
    "deployment.environment.name": deploymentEnvironment,
  }),
  spanProcessors:
    deployed && env.AXIOM_TOKEN
      ? [
          new BatchSpanProcessor(
            new OTLPTraceExporter({
              url: "https://api.axiom.co/v1/traces",
              headers: {
                Authorization: `Bearer ${env.AXIOM_TOKEN}`,
                "X-Axiom-Dataset": "spice-world-traces",
              },
            }),
          ),
        ]
      : [],
});
provider.register();

process.once("SIGTERM", () => provider.shutdown());
