import {
  deployed,
  deploymentEnvironment,
  env,
} from "@spice-world/server/lib/env";
import { SERVICE_NAME } from "@spice-world/server/lib/observability/telemetry";
import type { DrainContext } from "evlog";
import { initLogger } from "evlog";
import { createAxiomDrain } from "evlog/axiom";
import { createDrainPipeline } from "evlog/pipeline";

initLogger({
  enabled: env.NODE_ENV !== "test",
  env: { service: SERVICE_NAME, environment: deploymentEnvironment },
  pretty: !deployed,
  redact: {
    paths: ["body.shippingAddress"],
    builtins: [
      "creditCard",
      "email",
      "ipv4",
      "phone",
      "jwt",
      "bearer",
      "iban",
      "secrets",
      "apiKeys",
      "privateKey",
      "urlPassword",
    ],
  },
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
