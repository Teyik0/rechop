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
    if (url.host === "api.resend.com" && url.pathname === "/emails") {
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
    }
    return await realFetch(input, init);
  },
  realFetch,
);

export const lastEmailTo = (email: string) =>
  sentEmails.findLast(({ to }) => to.includes(email));
