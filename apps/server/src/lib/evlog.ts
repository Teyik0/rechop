import { deployed, env } from "@spice-world/server/lib/env";
import { SERVICE_NAME } from "@spice-world/server/lib/telemetry";
import type { DrainContext } from "evlog";
import { initLogger } from "evlog";
import { createAxiomDrain } from "evlog/axiom";
import { createDrainPipeline } from "evlog/pipeline";

initLogger({
  enabled: env.NODE_ENV !== "test",
  env: { service: SERVICE_NAME, environment: env.NODE_ENV },
  pretty: !deployed,
  redact: { paths: ["body.shippingAddress"] }, // built-in masking stays on
  drain:
    deployed && env.AXIOM_TOKEN
      ? createDrainPipeline<DrainContext>()(
          createAxiomDrain({
            apiKey: env.AXIOM_TOKEN,
            dataset: "spice-world-logs",
          }),
        )
      : undefined,
});
