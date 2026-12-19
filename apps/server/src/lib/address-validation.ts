import { useLogger } from "@rechop/server/plugins/logger.plugin";

import { env } from "./env";

interface Verdict {
  addressComplete?: boolean;
  possibleNextAction?: string;
  validationGranularity?: string;
}

const outcomeOf = (
  { possibleNextAction, validationGranularity, addressComplete }: Verdict,
  country: string,
) => {
  if (possibleNextAction === "FIX" || validationGranularity === "OTHER") {
    return country === "FR" ? "FIX" : "CONFIRM";
  }
  if (possibleNextAction?.startsWith("CONFIRM") || !addressComplete) {
    return "CONFIRM";
  }
  return "ACCEPT";
};

export const addressValidation = {
  async check({
    line1,
    line2,
    postalCode,
    city,
    region,
    country,
  }: {
    line1: string;
    line2?: string;
    postalCode: string;
    city: string;
    region?: string;
    country: string;
  }): Promise<"ACCEPT" | "CONFIRM" | "FIX" | null> {
    if (!env.GOOGLE_ADDRESS_KEY) {
      return null;
    }
    const log = useLogger();
    try {
      const response = await fetch(
        "https://addressvalidation.googleapis.com/v1:validateAddress",
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-goog-api-key": env.GOOGLE_ADDRESS_KEY,
          },
          body: JSON.stringify({
            address: {
              regionCode: country,
              postalCode: postalCode || undefined,
              administrativeArea: region,
              locality: city,
              addressLines: [line1, line2].filter(Boolean),
            },
          }),
          signal: AbortSignal.timeout(3000),
        },
      );
      if (!response.ok) {
        log.warn("Address validation refused", {
          addressValidation: { status: response.status },
        });
        return null;
      }
      const { result } = (await response.json()) as {
        result?: { verdict?: Verdict };
      };
      const verdict = result?.verdict ?? {};
      const outcome = outcomeOf(verdict, country);
      log.set({
        addressValidation: {
          outcome,
          possibleNextAction: verdict.possibleNextAction,
          validationGranularity: verdict.validationGranularity,
          addressComplete: verdict.addressComplete,
        },
      });
      return outcome;
    } catch (error) {
      log.warn("Address validation failed", {
        addressValidation: {
          error: error instanceof Error ? error.message : String(error),
        },
      });
      return null;
    }
  },
};
