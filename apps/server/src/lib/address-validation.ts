import { log } from "evlog";

import { env } from "./env";

interface Verdict {
  addressComplete?: boolean;
  possibleNextAction?: string;
  validationGranularity?: string;
}

export const addressValidation = {
  async check({
    line1,
    line2,
    postalCode,
    city,
  }: {
    line1: string;
    line2?: string;
    postalCode: string;
    city: string;
  }): Promise<"ACCEPT" | "CONFIRM" | "FIX" | null> {
    if (!env.GOOGLE_ADDRESS_KEY) {
      return null;
    }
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
              regionCode: "FR",
              postalCode,
              locality: city,
              addressLines: [line1, line2].filter(Boolean),
            },
          }),
          signal: AbortSignal.timeout(3000),
        },
      );
      if (!response.ok) {
        log.warn({
          message: "Address validation refused",
          status: response.status,
        });
        return null;
      }
      const { result } = (await response.json()) as {
        result?: { verdict?: Verdict };
      };
      const { possibleNextAction, validationGranularity, addressComplete } =
        result?.verdict ?? {};
      if (possibleNextAction === "FIX" || validationGranularity === "OTHER") {
        return "FIX";
      }
      if (possibleNextAction?.startsWith("CONFIRM") || !addressComplete) {
        return "CONFIRM";
      }
      return "ACCEPT";
    } catch (error) {
      log.warn({ message: "Address validation failed", error });
      return null;
    }
  },
};
