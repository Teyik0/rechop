import { deployed, env } from "@rechop/server/lib/env";
import { SERVICE_NAME } from "@rechop/server/lib/observability/telemetry";
import type { DrainContext, RedactConfig } from "evlog";
import { initLogger } from "evlog";
import { createAxiomDrain } from "evlog/axiom";
import { createDrainPipeline } from "evlog/pipeline";

const drain =
  deployed && env.AXIOM_TOKEN
    ? createDrainPipeline<DrainContext>()(
        createAxiomDrain({ apiKey: env.AXIOM_TOKEN, dataset: "rechop-logs" }),
      )
    : undefined;

export const flushLogs = async () => await drain?.flush();

export const redact = {
  paths: ["body.input", "body.placeId"],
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
} satisfies RedactConfig;

initLogger({
  enabled: env.NODE_ENV !== "test",
  env: { service: SERVICE_NAME, environment: env.NODE_ENV },
  pretty: !deployed,
  redact,
  drain,
});
