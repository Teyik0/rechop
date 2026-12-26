const VALIDATE = "https://addressvalidation.googleapis.com/v1:validateAddress";

export const UNKNOWN_STREET = "1 Rue Introuvable";
export const DOUBTFUL_STREET = "2 Rue Incertaine";
export const OUTAGE_STREET = "3 Rue en Panne";
export const IRISH_STREET = "4 Grafton Street";

const REGION = /^[A-Z]{2}$/u;

const VERDICTS: Record<string, object> = {
  [UNKNOWN_STREET]: {
    validationGranularity: "OTHER",
    possibleNextAction: "FIX",
  },
  [DOUBTFUL_STREET]: {
    validationGranularity: "ROUTE",
    possibleNextAction: "CONFIRM",
  },
};

Bun.env.GOOGLE_ADDRESS_KEY = "test-address-key";

export const validated: string[] = [];

export const beforeValidation = new Map<string, () => Promise<unknown>>();

const realFetch = globalThis.fetch;
globalThis.fetch = Object.assign(
  async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url !== VALIDATE) {
      return await realFetch(input, init);
    }
    const { address } = JSON.parse(String(init?.body)) as {
      address: { regionCode: string; addressLines: string[] };
    };
    if (
      init?.method !== "POST" ||
      new Headers(init.headers).get("x-goog-api-key") !==
        Bun.env.GOOGLE_ADDRESS_KEY ||
      !REGION.test(address.regionCode) ||
      !address.addressLines.length
    ) {
      return new Response(null, { status: 400 });
    }
    const [line1 = ""] = address.addressLines;
    validated.push(line1);
    await beforeValidation.get(line1)?.();
    if (line1 === OUTAGE_STREET) {
      return new Response(null, { status: 503 });
    }
    return Response.json({
      result: {
        verdict: VERDICTS[
          line1 === IRISH_STREET && address.regionCode !== "IE"
            ? DOUBTFUL_STREET
            : line1
        ] ?? {
          validationGranularity: "PREMISE",
          addressComplete: true,
          possibleNextAction: "ACCEPT",
        },
      },
    });
  },
  realFetch,
);
