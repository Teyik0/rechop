import { deployed, env } from "@rechop/server/lib/env";
import { SERVICE_NAME } from "@rechop/server/lib/observability/telemetry";
import type { DrainContext } from "evlog";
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

const IPV6 =
  /(?<![\w:])(?:[\da-f]{1,4}:){7}[\da-f]{1,4}(?![\w:])|(?<![\w:])(?:[\da-f]{1,4}:){1,6}:(?:[\da-f]{1,4}(?::[\da-f]{1,4}){0,5})?(?![\w:])|(?<![\w:])::(?:[\da-f]{1,4}(?::[\da-f]{1,4}){0,6})(?![\w:])/giu;

initLogger({
  enabled: env.NODE_ENV !== "test",
  env: { service: SERVICE_NAME, environment: env.NODE_ENV },
  pretty: !deployed,
  redact: {
    paths: ["body.delivery", "body.guest", "body.input", "body.placeId"],
    patterns: [IPV6],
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
  drain,
});
