export const COMPROMISED_PASSWORD = "compromised-password-42";

export const UNREACHABLE_DOMAIN = "unreachable.example.com";

export const sentEmails: {
  attachments?: { content: string; filename: string }[];
  html: string;
  key: string | null;
  reply_to?: string;
  subject: string;
  to: string | string[];
}[] = [];

export const unreachable = new Set<string>();

export const slow = new Map<string, Promise<void>>();

export const tooFast = new Set<string>();

const acceptedKeys = new Map<string, { body: string; id: string }>();

const sha1 = (text: string) =>
  new Bun.CryptoHasher("sha1").update(text).digest("hex").toUpperCase();

const segment = (value: object) =>
  Buffer.from(JSON.stringify(value)).toString("base64url");

export const GOOGLE_DOWN = "google-is-down";

export const googleExchanges: URLSearchParams[] = [];

export const googleCode = (account: {
  aud?: string;
  email?: string;
  email_verified: boolean;
  exp?: number;
  hd?: string;
  iss?: string;
  name?: string;
  sub: string;
}) =>
  segment({
    aud: Bun.env.GOOGLE_CLIENT_ID,
    exp: Math.floor(Date.now() / 1000) + 3600,
    iss: "https://accounts.google.com",
    ...account,
  });

const googleTokens = (code: string) => ({
  access_token: `token-${code}`,
  expires_in: 3600,
  id_token: `${segment({ alg: "RS256" })}.${code}.signature`,
  scope: "openid email profile",
  token_type: "Bearer",
});

const sendEmail = async (init: RequestInit | undefined) => {
  const body = String(init?.body);
  const sent = JSON.parse(body);
  const key = new Headers(init?.headers).get("idempotency-key");
  const [to] = [sent.to].flat();
  if (to.endsWith(`@${UNREACHABLE_DOMAIN}`) || unreachable.has(to)) {
    return Response.json({ message: "Down" }, { status: 500 });
  }
  if (tooFast.delete(to)) {
    return Response.json(
      { name: "rate_limit_exceeded", message: "Too many requests" },
      { status: 429 },
    );
  }
  await slow.get(to);
  const accepted = key ? acceptedKeys.get(key) : undefined;
  if (accepted) {
    return accepted.body === body
      ? Response.json({ id: accepted.id })
      : Response.json(
          { name: "invalid_idempotent_request", message: "Key used" },
          { status: 409 },
        );
  }
  const id = crypto.randomUUID();
  if (key) {
    acceptedKeys.set(key, { body, id });
  }
  sentEmails.push({ ...sent, key });
  return Response.json({ id });
};

const realFetch = globalThis.fetch;
globalThis.fetch = Object.assign(
  async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.host === "api.pwnedpasswords.com") {
      const hash = sha1(COMPROMISED_PASSWORD);
      return new Response(
        url.pathname === `/range/${hash.slice(0, 5)}`
          ? `${hash.slice(5)}:42`
          : "",
      );
    }
    if (url.host === "oauth2.googleapis.com" && url.pathname === "/token") {
      const sent = new URLSearchParams(String(init?.body));
      const code = sent.get("code");
      googleExchanges.push(sent);
      return code === GOOGLE_DOWN
        ? Response.json({ error: "server_error" }, { status: 503 })
        : Response.json(googleTokens(code ?? ""));
    }
    if (url.host === "api.resend.com" && url.pathname === "/emails") {
      return await sendEmail(init);
    }
    return await realFetch(input, init);
  },
  realFetch,
);

export const lastEmailTo = (email: string) =>
  sentEmails.findLast(({ to }) => to.includes(email));
