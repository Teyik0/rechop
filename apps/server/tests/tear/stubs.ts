const PURGE_URL = "https://api.vercel.com/v1/edge-cache/";
const PURGE_PROJECTS = ["prj_server", "prj_storefront"];
const ADDRESS_URL =
  "https://addressvalidation.googleapis.com/v1:validateAddress";
const UNKNOWN_STREET = "1 Rue Introuvable";
const DOUBTFUL_STREET = "2 Rue Incertaine";
const OUTAGE_STREET = "3 Rue En Panne";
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

const INSTALLED = Symbol.for("rechop.tear.stubs");

function purgeResponse(url: URL, init?: RequestInit): Response | undefined {
  const auth = new Headers(init?.headers).get("authorization");
  const body = JSON.parse(String(init?.body)) as {
    tags: string[];
    target: string;
  };
  const valid =
    init?.method === "POST" &&
    auth === `Bearer ${Bun.env.VERCEL_PURGE_TOKEN}` &&
    PURGE_PROJECTS.includes(url.searchParams.get("projectIdOrName") ?? "") &&
    url.searchParams.get("teamId") === Bun.env.VERCEL_TEAM_ID &&
    body.target === Bun.env.VERCEL_ENV &&
    body.tags.length > 0 &&
    body.tags.length <= 16;
  return new Response(null, { status: valid ? 200 : 400 });
}

function addressResponse(init?: RequestInit): Response | undefined {
  const { address } = JSON.parse(String(init?.body)) as {
    address: { regionCode: string; addressLines: string[] };
  };
  const valid =
    init?.method === "POST" &&
    new Headers(init.headers).get("x-goog-api-key") ===
      Bun.env.GOOGLE_ADDRESS_KEY &&
    address.regionCode === "FR" &&
    address.addressLines.length > 0;
  if (!valid) {
    return new Response(null, { status: 400 });
  }
  const [line1 = ""] = address.addressLines;
  if (line1 === OUTAGE_STREET) {
    return new Response(null, { status: 503 });
  }
  return Response.json({
    result: {
      verdict: VERDICTS[line1] ?? {
        validationGranularity: "PREMISE",
        addressComplete: true,
        possibleNextAction: "ACCEPT",
      },
    },
  });
}

function authResponse(url: URL): Response | undefined {
  if (url.host === "api.pwnedpasswords.com") {
    return new Response("");
  }
  if (url.host === "api.resend.com" && url.pathname === "/emails") {
    return Response.json({ id: crypto.randomUUID() });
  }
  return undefined;
}

export function installStubs() {
  const g = globalThis as { [INSTALLED]?: boolean };
  if (g[INSTALLED]) {
    return;
  }
  g[INSTALLED] = true;
  const realFetch = globalThis.fetch;
  globalThis.fetch = Object.assign(
    (
      input: Parameters<typeof fetch>[0],
      init?: Parameters<typeof fetch>[1],
    ) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      let stubbed: Response | undefined;
      if (url.href.startsWith(PURGE_URL)) {
        stubbed = purgeResponse(url, init);
      } else if (url.href === ADDRESS_URL) {
        stubbed = addressResponse(init);
      } else {
        stubbed = authResponse(url);
      }
      return stubbed ? Promise.resolve(stubbed) : realFetch(input, init);
    },
    realFetch,
  ) as typeof fetch;
}
